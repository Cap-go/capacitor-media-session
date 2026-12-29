import Capacitor
import Foundation
import MediaPlayer

extension MediaSessionPlugin {
    /// Registers a native handler for a media session action.
    @objc func setActionHandler(_ call: CAPPluginCall) {
        guard let action = call.getString("action") else {
            call.reject("action is required")
            return
        }

        let enabled = call.getBool("enabled") ?? true
        let (listener, generationAtEnqueue) = listenerSnapshot()
        let stamp = call.getInt("expectedGeneration").flatMap(UInt64.init(exactly:))
        // JS released before generations existed sends no stamp. Every page load resets the bridge, so
        // such a call belongs to the current page unless it was already queued when that page started.
        guard stamp != nil || !isNavigating else {
            call.reject("Stale media session registration from a previous page")
            return
        }
        let expected = stamp ?? generationAtEnqueue
        // Older JS may add its listener after registering, as it could on older binaries.
        let installed = stamp == nil ? generationAtEnqueue : listener
        DispatchQueue.main.async {
            #if DEBUG
            self.testingWillApplySetActionHandlerOnMain?(generationAtEnqueue)
            #endif
            let generation = self.listenerSnapshot().reset
            if expected == generation, installed == generation, generationAtEnqueue == generation {
                guard self.applySetActionHandler(call: call, action: action, enabled: enabled) else {
                    return
                }
            }
            call.resolve(["generation": min(expected, installed), "resetGeneration": generation])
        }
        #if DEBUG
        testingSetActionHandlerDidEnqueueHandler?()
        #endif
    }

    @discardableResult
    func applySetActionHandler(call: CAPPluginCall, action: String, enabled: Bool) -> Bool {
        let commandCenter = MPRemoteCommandCenter.shared()

        guard let command = remoteCommandRegistering(for: action, commandCenter: commandCenter) else {
            call.reject("Unsupported action: \(action)")
            return false
        }
        configureActionHandler(action: action, enabled: enabled, command: command)
        return true
    }

    func configureActionHandler(action: String, enabled: Bool, command: RemoteCommandRegistering) {
        guard enabled else {
            removeActionTarget(for: action)
            return
        }
        guard actionTargetTokens[action] == nil else { return }
        RemoteCommandOwnership.acquire(command)
        let registration = UUID()
        let handler: (MPRemoteCommandEvent?) -> MPRemoteCommandHandlerStatus = { [weak self] event in
            // MediaPlayer does not document which thread this runs on.
            guard let listeners = self?.actionListeners(for: action, registration: registration) else {
                return .commandFailed
            }
            var data: [String: Any] = ["action": action]
            if action == "seekto" {
                guard let positionEvent = event as? MPChangePlaybackPositionCommandEvent else {
                    return .commandFailed
                }
                data["seekTime"] = positionEvent.positionTime
            }
            // Like notifyListeners, but that reads the listener table without the lock.
            for listener in listeners {
                listener.resolve(data)
            }
            return .success
        }
        let target = RemoteCommandTarget(command: command, registration: registration, handler: handler)
        replaceActionTarget(for: action, with: target)
        #if DEBUG
        testingRemoteCommandTargetSpy?.recordAdd(action: action, token: target.token)
        #endif
    }

    /// The listeners to call for a command, or nil if its registration is gone. Safe on any thread.
    func actionListeners(for action: String, registration: UUID) -> [CAPPluginCall]? {
        remoteCommandGenerationLock.lock()
        defer { remoteCommandGenerationLock.unlock() }
        guard actionTargetTokens[action]?.registration == registration else { return nil }
        return getListeners("actionHandler") ?? []
    }

    func removeActionTarget(for action: String) {
        guard let target = replaceActionTarget(for: action, with: nil) else { return }
        target.remove()
        #if DEBUG
        testingRemoteCommandTargetSpy?.recordRemove(action: action, token: target.token)
        #endif
    }

    func remoteCommandRegistering(
        for action: String,
        commandCenter: MPRemoteCommandCenter
    ) -> RemoteCommandRegistering? {
        #if DEBUG
        if let command = testingRemoteCommandForAction?(action) {
            return command
        }
        #endif
        return remoteCommand(for: action, commandCenter: commandCenter)
    }

    func remoteCommand(for action: String, commandCenter: MPRemoteCommandCenter) -> MPRemoteCommand? {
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

    func tearDownAllRemoteCommandTargets() {
        for action in Array(actionTargetTokens.keys) {
            removeActionTarget(for: action)
        }
    }
}
