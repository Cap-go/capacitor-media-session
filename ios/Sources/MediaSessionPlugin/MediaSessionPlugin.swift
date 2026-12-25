import Capacitor
import Foundation
import MediaPlayer

@objc(MediaSessionPlugin)
public class MediaSessionPlugin: CAPPlugin, CAPBridgedPlugin {
    private let pluginVersion: String = "9.0.4"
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
    // Changes only on main and under remoteCommandGenerationLock. Reads off main need the lock.
    private(set) var actionTargetTokens: [String: RemoteCommandTarget] = [:]
    var metadataRequestGeneration: UInt64 = 0
    private var remoteCommandConfigurationGeneration: UInt64 = 0
    // Navigations whose previous page may still have calls waiting on the bridge queue.
    private var pendingNavigations = 0
    // Not recursive. Also guards Capacitor's listener table, which has no lock of its own.
    let remoteCommandGenerationLock = NSLock()

    #if DEBUG
    internal var testingRemoteCommandTargetSpy: TestingRemoteCommandTargetSpy?
    internal var testingSetActionHandlerDidEnqueueHandler: (() -> Void)?
    internal var testingWillApplySetActionHandlerOnMain: ((UInt64) -> Void)?
    internal var testingRemoteCommandForAction: ((String) -> RemoteCommandRegistering?)?
    #endif

    func listenerSnapshot() -> (installed: UInt64, reset: UInt64) {
        remoteCommandGenerationLock.lock()
        defer { remoteCommandGenerationLock.unlock() }
        return (actionListenerGeneration, remoteCommandConfigurationGeneration)
    }

    /// Returns the target that was registered before. Call on main.
    @discardableResult
    func replaceActionTarget(for action: String, with target: RemoteCommandTarget?) -> RemoteCommandTarget? {
        remoteCommandGenerationLock.lock()
        defer { remoteCommandGenerationLock.unlock() }
        let previous = actionTargetTokens[action]
        actionTargetTokens[action] = target
        return previous
    }

    /// True while calls that the previous page queued may still be running.
    var isNavigating: Bool {
        remoteCommandGenerationLock.lock()
        defer { remoteCommandGenerationLock.unlock() }
        return pendingNavigations > 0
    }

    #if DEBUG
    func testingTearDownAllRemoteCommandTargets() {
        remoteCommandGenerationLock.lock()
        remoteCommandConfigurationGeneration &+= 1
        // Unlike a bridge reset this test teardown retains the listener.
        actionListenerGeneration = remoteCommandConfigurationGeneration
        remoteCommandGenerationLock.unlock()
        tearDownAllRemoteCommandTargets()
    }
    #endif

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
    private var actionListenerGeneration: UInt64 = 0

    override public func addListener(_ call: CAPPluginCall) {
        remoteCommandGenerationLock.lock()
        defer { remoteCommandGenerationLock.unlock() }
        super.addListener(call)
        if call.getString("eventName") == "actionHandler" {
            actionListenerGeneration = remoteCommandConfigurationGeneration
        }
    }

    override public func removeListener(_ call: CAPPluginCall) {
        remoteCommandGenerationLock.lock()
        defer { remoteCommandGenerationLock.unlock() }
        super.removeListener(call)
    }

    override public func removeAllListeners(_ call: CAPPluginCall) {
        resetListeners(call, onMain: Thread.isMainThread)
    }

    private func finishNavigation() {
        remoteCommandGenerationLock.lock()
        pendingNavigations -= 1
        remoteCommandGenerationLock.unlock()
    }

    func resetListeners(_ call: CAPPluginCall, onMain: Bool) {
        remoteCommandGenerationLock.lock()
        let removed = hasListeners("actionHandler")
        // Capacitor clears the listener arrays separately from its saved calls.
        for case let listeners as [CAPPluginCall] in eventListeners?.allValues ?? [] {
            for listener in listeners {
                listener.keepAlive = false
                bridge?.releaseCall(withID: listener.callbackId)
            }
        }
        remoteCommandConfigurationGeneration &+= 1
        let generation = remoteCommandConfigurationGeneration
        // Capacitor resets on main at every navigation. Public removal arrives on the bridge queue.
        if onMain {
            super.removeAllListeners(call)
            pendingNavigations += 1
            // Calls from the previous page run before this marker.
            if let capacitorBridge = bridge as? CapacitorBridge {
                capacitorBridge.dispatchQueue.async { [weak self] in self?.finishNavigation() }
            } else {
                DispatchQueue.main.async { [weak self] in self?.finishNavigation() }
            }
        } else {
            // Same as super, which would also resolve the call before the commands are torn down.
            eventListeners?.removeAllObjects()
            // Queue teardown before a new registration can observe this generation.
            DispatchQueue.main.async {
                self.tearDownAllRemoteCommandTargets()
                call.resolve()
            }
        }
        remoteCommandGenerationLock.unlock()
        if onMain { tearDownAllRemoteCommandTargets() }
        if removed {
            bridge?.triggerWindowJSEvent(
                eventName: "capgoMediaSessionListenersRemoved",
                data: #"{"generation":\#(generation)}"#
            )
        }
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
