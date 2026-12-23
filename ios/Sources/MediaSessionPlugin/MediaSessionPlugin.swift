import AVFoundation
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

    private var nowPlayingInfo: [String: Any] = [:]
    private var actionTargetTokens: [String: Any] = [:]
    private var registeredActionEmitters: [String: () -> Void] = [:]
    private var remoteCommandIsEnabledSnapshot: [String: Bool] = [:]
    private var remoteCommandIsEnabledOwnedTrue: Set<String> = []
    private var remoteCommandIsEnabledAfterRegistration: [String: Bool] = [:]
    private var remoteCommandIsEnabledAppliedByPlugin: [String: Bool] = [:]
    private var metadataRequestGeneration: UInt64 = 0
    private var remoteCommandConfigurationGeneration: UInt64 = 0

    deinit {
        tearDownAllRemoteCommandTargets()
    }

    internal var testingRemoteCommandRemoveTargetHandler: ((String) -> Void)?
    internal var testingRemoteCommandRemoveTargetImpl: ((MPRemoteCommand, Any) -> Void)?
    internal private(set) var testingRecordedProductionRemoveTargetCount: Int = 0

    public override func removeAllListeners(_ call: CAPPluginCall) {
        let tearDown = {
            self.tearDownAllRemoteCommandTargets()
        }
        if Thread.isMainThread {
            tearDown()
        } else {
            DispatchQueue.main.sync(execute: tearDown)
        }
        super.removeAllListeners(call)
    }

    internal final class TestingRemoteCommandTargetSpy {
        private(set) var addedTargets: [(action: String, token: Any)] = []
        private(set) var removedTargets: [(action: String, token: Any)] = []

        func recordAdd(action: String, token: Any) {
            addedTargets.append((action, token))
        }

        func recordRemove(action: String, token: Any) {
            removedTargets.append((action, token))
        }
    }

    internal var testingRemoteCommandTargetSpy: TestingRemoteCommandTargetSpy?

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
                self.configureAudioSessionForNowPlaying()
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

    /// Registers a native handler for a media session action.
    @objc func setActionHandler(_ call: CAPPluginCall) {
        guard let action = call.getString("action") else {
            call.reject("action is required")
            return
        }

        let enabled = call.getBool("enabled", true)
        let generationAtEnqueue: UInt64 = DispatchQueue.main.sync {
            self.remoteCommandConfigurationGeneration
        }
        let apply = {
            guard generationAtEnqueue == self.remoteCommandConfigurationGeneration else {
                call.resolve()
                return
            }
            self.applySetActionHandler(call: call, action: action, enabled: enabled)
            call.resolve()
        }
        if Thread.isMainThread {
            apply()
            return
        }
        DispatchQueue.main.async(execute: apply)
    }

    private func applySetActionHandler(call: CAPPluginCall, action: String, enabled: Bool) {
        let commandCenter = MPRemoteCommandCenter.shared()

        switch action {
            case "play":
                self.configureActionHandler(
                    action: action,
                    enabled: enabled,
                    command: commandCenter.playCommand,
                    emit: { [weak self] in
                        self?.notifyListeners("actionHandler", data: ["action": "play"])
                    }
                )
            case "pause":
                self.configureActionHandler(
                    action: action,
                    enabled: enabled,
                    command: commandCenter.pauseCommand,
                    emit: { [weak self] in
                        self?.notifyListeners("actionHandler", data: ["action": "pause"])
                    }
                )
            case "nexttrack":
                self.configureActionHandler(
                    action: action,
                    enabled: enabled,
                    command: commandCenter.nextTrackCommand,
                    emit: { [weak self] in
                        self?.notifyListeners("actionHandler", data: ["action": "nexttrack"])
                    }
                )
            case "previoustrack":
                self.configureActionHandler(
                    action: action,
                    enabled: enabled,
                    command: commandCenter.previousTrackCommand,
                    emit: { [weak self] in
                        self?.notifyListeners("actionHandler", data: ["action": "previoustrack"])
                    }
                )
            case "seekforward":
                self.configureActionHandler(
                    action: action,
                    enabled: enabled,
                    command: commandCenter.skipForwardCommand,
                    emit: { [weak self] in
                        self?.notifyListeners("actionHandler", data: ["action": "seekforward"])
                    }
                )
            case "seekbackward":
                self.configureActionHandler(
                    action: action,
                    enabled: enabled,
                    command: commandCenter.skipBackwardCommand,
                    emit: { [weak self] in
                        self?.notifyListeners("actionHandler", data: ["action": "seekbackward"])
                    }
                )
            case "stop":
                self.configureActionHandler(
                    action: action,
                    enabled: enabled,
                    command: commandCenter.stopCommand,
                    emit: { [weak self] in
                        self?.notifyListeners("actionHandler", data: ["action": "stop"])
                    }
                )
            case "seekto":
                self.configureActionHandler(
                    action: action,
                    enabled: enabled,
                    command: commandCenter.changePlaybackPositionCommand,
                    handler: { [weak self] event in
                        guard let positionEvent = event as? MPChangePlaybackPositionCommandEvent else {
                            return .commandFailed
                        }
                        self?.notifyListeners("actionHandler", data: [
                            "action": "seekto",
                            "seekTime": positionEvent.positionTime
                        ])
                        return .success
                    }
                )
        default:
            call.reject("Unsupported action: \(action)")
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

    private func configureActionHandler(
        action: String,
        enabled: Bool,
        command: MPRemoteCommand,
        handler: @escaping (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus
    ) {
        guard enabled else {
            releaseOwnedRemoteCommandIsEnabled(for: action, command: command)
            removeActionTarget(for: action, command: command)
            return
        }
        removeActionTarget(for: action, command: command)
        registeredActionEmitters.removeValue(forKey: action)
        markRemoteCommandEnabledIfNeeded(for: action, command: command)
        let token = command.addTarget(handler: handler)
        actionTargetTokens[action] = token
        testingRemoteCommandTargetSpy?.recordAdd(action: action, token: token)
        recordRemoteCommandIsEnabledAfterRegistration(for: action, command: command)
    }

    private func configureActionHandler(
        action: String,
        enabled: Bool,
        command: MPRemoteCommand,
        emit: @escaping () -> Void
    ) {
        guard enabled else {
            releaseOwnedRemoteCommandIsEnabled(for: action, command: command)
            removeActionTarget(for: action, command: command)
            return
        }
        removeActionTarget(for: action, command: command)
        registeredActionEmitters[action] = emit
        let handler: (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus = { _ in
            emit()
            return .success
        }
        markRemoteCommandEnabledIfNeeded(for: action, command: command)
        let token = command.addTarget(handler: handler)
        actionTargetTokens[action] = token
        testingRemoteCommandTargetSpy?.recordAdd(action: action, token: token)
        recordRemoteCommandIsEnabledAfterRegistration(for: action, command: command)
    }

    private func markRemoteCommandEnabledIfNeeded(for action: String, command: MPRemoteCommand) {
        if remoteCommandIsEnabledSnapshot[action] == nil {
            remoteCommandIsEnabledSnapshot[action] = command.isEnabled
        }
        if command.isEnabled == false {
            command.isEnabled = true
            remoteCommandIsEnabledOwnedTrue.insert(action)
            remoteCommandIsEnabledAppliedByPlugin[action] = true
        }
    }

    private func recordRemoteCommandIsEnabledAfterRegistration(for action: String, command: MPRemoteCommand) {
        remoteCommandIsEnabledAfterRegistration[action] = command.isEnabled
    }

    private func releaseOwnedRemoteCommandIsEnabled(for action: String, command: MPRemoteCommand) {
        let snapshot = remoteCommandIsEnabledSnapshot.removeValue(forKey: action)
        let afterRegistration = remoteCommandIsEnabledAfterRegistration.removeValue(forKey: action)
        guard remoteCommandIsEnabledOwnedTrue.remove(action) != nil else {
            _ = remoteCommandIsEnabledAppliedByPlugin.removeValue(forKey: action)
            return
        }
        guard let applied = remoteCommandIsEnabledAppliedByPlugin.removeValue(forKey: action) else {
            return
        }
        guard let snap = snapshot, snap == false else {
            return
        }
        guard let whenRegistered = afterRegistration, command.isEnabled == whenRegistered, command.isEnabled == applied else {
            return
        }
        command.isEnabled = snap
    }

    private func detachRemoteCommandTarget(from command: MPRemoteCommand, token: Any, action: String) {
        if let removeImpl = testingRemoteCommandRemoveTargetImpl {
            removeImpl(command, token)
        } else {
            command.removeTarget(token)
            testingRecordedProductionRemoveTargetCount += 1
        }
        testingRemoteCommandRemoveTargetHandler?(action)
    }

    private func removeActionTarget(for action: String, command: MPRemoteCommand) {
        if let token = actionTargetTokens.removeValue(forKey: action) {
            detachRemoteCommandTarget(from: command, token: token, action: action)
            testingRemoteCommandTargetSpy?.recordRemove(action: action, token: token)
        }
        registeredActionEmitters.removeValue(forKey: action)
        remoteCommandIsEnabledAfterRegistration.removeValue(forKey: action)
    }

    private func remoteCommand(for action: String, commandCenter: MPRemoteCommandCenter) -> MPRemoteCommand? {
        switch action {
        case "play":
            return commandCenter.playCommand
        case "pause":
            return commandCenter.pauseCommand
        case "nexttrack":
            return commandCenter.nextTrackCommand
        case "previoustrack":
            return commandCenter.previousTrackCommand
        case "seekforward":
            return commandCenter.skipForwardCommand
        case "seekbackward":
            return commandCenter.skipBackwardCommand
        case "stop":
            return commandCenter.stopCommand
        case "seekto":
            return commandCenter.changePlaybackPositionCommand
        default:
            return nil
        }
    }

    private func tearDownAllRemoteCommandTargets() {
        remoteCommandConfigurationGeneration &+= 1
        let commandCenter = MPRemoteCommandCenter.shared()
        let registeredActions = Array(actionTargetTokens.keys)
        for action in registeredActions {
            guard let command = remoteCommand(for: action, commandCenter: commandCenter) else {
                continue
            }
            removeActionTarget(for: action, command: command)
        }
        remoteCommandIsEnabledSnapshot.removeAll()
        remoteCommandIsEnabledOwnedTrue.removeAll()
        remoteCommandIsEnabledAfterRegistration.removeAll()
        remoteCommandIsEnabledAppliedByPlugin.removeAll()
        registeredActionEmitters.removeAll()
    }

    internal func testingTearDownAllRemoteCommandTargets() {
        tearDownAllRemoteCommandTargets()
    }

    internal func testingResetProductionRemoveTargetCount() {
        testingRecordedProductionRemoveTargetCount = 0
    }

    internal func testingSimulateBridgeResetRemoveAllListeners(_ call: CAPPluginCall) {
        removeAllListeners(call)
    }

    /// Whether `configureActionHandler` currently holds an MPRemoteCommand target token for the action.
    internal func testingHasRegisteredRemoteTarget(_ action: String) -> Bool {
        return actionTargetTokens[action] != nil
    }

    /// Invokes the native remote-command path registered for an action (used by XCTest).
    internal func testingInvokeRemoteCommand(_ action: String) {
        registeredActionEmitters[action]?()
    }

    private func configureAudioSessionForNowPlaying() {
        let upgradeDefaultSession = getConfig().getBoolean("iosAutoConfigureAudioSession", true)
        AudioSessionActivator.activateForNowPlaying(
            AVAudioSession.sharedInstance(),
            upgradeDefaultSession: upgradeDefaultSession
        )
    }

    private func loadArtwork(from urlString: String, completion: @escaping (UIImage?) -> Void) {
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

    private func publishNowPlayingInfo() {
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nowPlayingInfo
    }
}