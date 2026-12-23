import Capacitor
import Foundation
import MediaPlayer

@objc(MediaSessionPlugin)
public class MediaSessionPlugin: CAPPlugin, CAPBridgedPlugin {
    private let pluginVersion: String = "9.0.3"
    public let identifier = "MediaSessionPlugin"
    public let jsName = "MediaSession"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setMetadata", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPlaybackState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setActionHandler", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPositionState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPluginVersion", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getDiagnosticState", returnType: CAPPluginReturnPromise)
    ]

    var nowPlayingInfo: [String: Any] = [:]
    var actionTargetTokens: [String: RemoteCommandTarget] = [:]
    var registeredActionEmitters: [String: () -> Void] = [:]
    var metadataRequestGeneration: UInt64 = 0
    private var remoteCommandConfigurationGeneration: UInt64 = 0
    private let remoteCommandGenerationLock = NSLock()

    #if DEBUG
    internal var testingRemoteCommandRemoveTargetHandler: ((String) -> Void)?
    internal var testingRemoteCommandTargetRemoverFactory: ((MPRemoteCommand) -> RemoteCommandTargetRemoving)?
    internal var testingRemoteCommandTargetSpy: TestingRemoteCommandTargetSpy?
    internal var testingSetActionHandlerDidEnqueueHandler: (() -> Void)?
    internal var testingWillApplySetActionHandlerOnMain: ((UInt64) -> Void)?
    internal var testingRemoteCommandForAction: ((String) -> RemoteCommandRegistering?)?
    #endif

    func snapshotRemoteCommandGeneration() -> UInt64 {
        remoteCommandGenerationLock.lock()
        defer { remoteCommandGenerationLock.unlock() }
        return remoteCommandConfigurationGeneration
    }

    @discardableResult
    func bumpRemoteCommandConfigurationGeneration() -> UInt64 {
        remoteCommandGenerationLock.lock()
        defer { remoteCommandGenerationLock.unlock() }
        remoteCommandConfigurationGeneration &+= 1
        return remoteCommandConfigurationGeneration
    }

    func remoteCommandTargetRemover(for command: MPRemoteCommand) -> RemoteCommandTargetRemoving {
        #if DEBUG
        if let factory = testingRemoteCommandTargetRemoverFactory {
            return factory(command)
        }
        #endif
        return MPRemoteCommandTargetRemover(command: command)
    }

    deinit {
        let tokensByAction = actionTargetTokens
        guard !tokensByAction.isEmpty else {
            return
        }
        if Thread.isMainThread {
            RemoteCommandTargetTeardown.removeTokens(tokensByAction)
        } else {
            DispatchQueue.main.async {
                RemoteCommandTargetTeardown.removeTokens(tokensByAction)
            }
        }
    }

    // A reset between addListener and registration must still invalidate that listener.
    private(set) var actionListenerGeneration: UInt64 = 0

    override public func addListener(_ call: CAPPluginCall) {
        if call.getString("eventName") == "actionHandler" {
            actionListenerGeneration = snapshotRemoteCommandGeneration()
        }
        super.addListener(call)
    }

    override public func removeAllListeners(_ call: CAPPluginCall) {
        if Thread.isMainThread {
            let generation = bumpRemoteCommandConfigurationGeneration()
            tearDownAllRemoteCommandTargets()
            clearActionListeners(call, generation: generation)
            return
        }
        resetListenersFromBridge(call)
    }

    func resetListenersFromBridge(_ call: CAPPluginCall) {
        // Publish the new generation and queue its reset before another registration can snapshot it.
        remoteCommandGenerationLock.lock()
        remoteCommandConfigurationGeneration &+= 1
        let generation = remoteCommandConfigurationGeneration
        DispatchQueue.main.async {
            self.tearDownAllRemoteCommandTargets()
        }
        remoteCommandGenerationLock.unlock()
        // Clear listeners on the serial bridge queue before the next addListener can run.
        clearActionListeners(call, generation: generation)
    }

    private func clearActionListeners(_ call: CAPPluginCall, generation: UInt64) {
        // Capacitor drops plugin callbacks before forwarding removeAllListeners.
        if hasListeners("actionHandler") {
            bridge?.triggerWindowJSEvent(
                eventName: "capgoMediaSessionListenersRemoved",
                data: #"{"generation":\#(generation)}"#
            )
        }
        super.removeAllListeners(call)
    }

    /// Sets the Now Playing metadata (title, artist, album, artwork).
    @objc func setMetadata(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.metadataRequestGeneration &+= 1
            let requestGeneration = self.metadataRequestGeneration
            let title = call.getString("title")
            let artist = call.getString("artist")
            let album = call.getString("album")

            if let artworkArray = call.getArray("artwork"),
               artworkArray.count > 0,
               let firstArtwork = artworkArray[0] as? [String: Any],
               let src = firstArtwork["src"] as? String {
                self.loadArtwork(from: src) { image in
                    DispatchQueue.main.async {
                        guard requestGeneration == self.metadataRequestGeneration else {
                            call.resolve()
                            return
                        }
                        let artwork = image.map { loadedImage in
                            MPMediaItemArtwork(boundsSize: loadedImage.size) { _ in loadedImage }
                        }
                        self.nowPlayingInfo = NowPlayingInfoMutator.replacingMetadata(
                            in: self.nowPlayingInfo,
                            title: title,
                            artist: artist,
                            album: album,
                            artwork: artwork
                        )
                        self.publishNowPlayingInfo()
                        call.resolve()
                    }
                }
                return
            }

            self.nowPlayingInfo = NowPlayingInfoMutator.replacingMetadata(
                in: self.nowPlayingInfo,
                title: title,
                artist: artist,
                album: album,
                artwork: nil
            )
            self.publishNowPlayingInfo()
            call.resolve()
        }
    }

    /// Updates the playback state (playing/paused/none).
    @objc func setPlaybackState(_ call: CAPPluginCall) {
        guard let stateString = call.getString("playbackState") else {
            call.reject("playbackState is required")
            return
        }

        DispatchQueue.main.async {
            var playbackUpdates: [String: Any] = [:]

            switch stateString {
            case "playing":
                playbackUpdates[MPNowPlayingInfoPropertyPlaybackRate] = 1.0
            case "paused":
                playbackUpdates[MPNowPlayingInfoPropertyPlaybackRate] = 0.0
            default:
                playbackUpdates[MPNowPlayingInfoPropertyPlaybackRate] = 0.0
            }

            playbackUpdates[MPNowPlayingInfoPropertyDefaultPlaybackRate] = 1.0

            self.nowPlayingInfo = NowPlayingInfoMutator.mergingPlaybackFields(
                into: self.nowPlayingInfo,
                updates: playbackUpdates
            )
            self.publishNowPlayingInfo()
            call.resolve()
        }
    }

    /// Updates playback position state (duration, position, playbackRate).
    @objc func setPositionState(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var playbackUpdates: [String: Any] = [:]

            if let duration = call.getDouble("duration") {
                playbackUpdates[MPMediaItemPropertyPlaybackDuration] = max(0, duration)
            }
            if let position = call.getDouble("position") {
                let duration = (playbackUpdates[MPMediaItemPropertyPlaybackDuration] as? Double)
                    ?? (self.nowPlayingInfo[MPMediaItemPropertyPlaybackDuration] as? Double)
                    ?? call.getDouble("duration")
                    ?? 0
                let clampedPosition = max(0, min(position, max(0, duration)))
                playbackUpdates[MPNowPlayingInfoPropertyElapsedPlaybackTime] = clampedPosition
            }
            if let playbackRate = call.getDouble("playbackRate") {
                playbackUpdates[MPNowPlayingInfoPropertyPlaybackRate] = playbackRate
            }
            playbackUpdates[MPNowPlayingInfoPropertyDefaultPlaybackRate] = 1.0

            self.nowPlayingInfo = NowPlayingInfoMutator.mergingPlaybackFields(
                into: self.nowPlayingInfo,
                updates: playbackUpdates
            )
            self.publishNowPlayingInfo()
            call.resolve()
        }
    }

    /// Returns the native plugin version.
    @objc func getPluginVersion(_ call: CAPPluginCall) {
        call.resolve(["version": self.pluginVersion])
    }

    @objc func getDiagnosticState(_ call: CAPPluginCall) {
        call.resolve(["orphanMediaButtonGuardCount": 0])
    }

    fileprivate func loadArtwork(from urlString: String, completion: @escaping (UIImage?) -> Void) {
        guard let url = URL(string: urlString) else {
            completion(nil)
            return
        }

        if url.isFileURL {
            if let image = UIImage(contentsOfFile: url.path) {
                completion(image)
            } else {
                completion(nil)
            }
            return
        }

        URLSession.shared.dataTask(with: url) { data, _, _ in
            guard let data = data, let image = UIImage(data: data) else {
                DispatchQueue.main.async {
                    completion(nil)
                }
                return
            }
            DispatchQueue.main.async {
                completion(image)
            }
        }.resume()
    }

    fileprivate func publishNowPlayingInfo() {
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nowPlayingInfo
    }
}
