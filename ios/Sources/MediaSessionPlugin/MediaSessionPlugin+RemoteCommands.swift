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
        #if DEBUG
        testingSetActionHandlerDidEnqueueHandler?()
        #endif
        let applyOnMain = { [self] in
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
        if Thread.isMainThread {
            applyOnMain()
        } else {
            DispatchQueue.main.async(execute: applyOnMain)
        }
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
            guard self?.actionTargetTokens[action]?.registration == registration else { return .commandFailed }
            var data: [String: Any] = ["action": action]
            if action == "seekto" {
                guard let positionEvent = event as? MPChangePlaybackPositionCommandEvent else {
                    return .commandFailed
                }
                data["seekTime"] = positionEvent.positionTime
            }
            self?.notifyListeners("actionHandler", data: data)
            return .success
        }
        let target = RemoteCommandTarget(command: command, registration: registration, handler: handler)
        actionTargetTokens[action] = target
        #if DEBUG
        testingRemoteCommandTargetSpy?.recordAdd(action: action, token: target.token)
        #endif
    }

    func removeActionTarget(for action: String) {
        guard let target = actionTargetTokens.removeValue(forKey: action) else { return }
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
