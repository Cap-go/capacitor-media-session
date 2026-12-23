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
        let generationAtEnqueue = snapshotRemoteCommandGeneration()
        DispatchQueue.main.async {
            #if DEBUG
            self.testingWillApplySetActionHandlerOnMain?(generationAtEnqueue)
            #endif
            guard generationAtEnqueue == self.snapshotRemoteCommandGeneration() else {
                call.resolve()
                return
            }
            guard self.applySetActionHandler(call: call, action: action, enabled: enabled) else {
                return
            }
            call.resolve()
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
        if action == "seekto" {
            configureActionHandler(
                action: action,
                enabled: enabled,
                command: command,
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
        } else {
            configureActionHandler(action: action, enabled: enabled, command: command, emit: { [weak self] in
                self?.notifyListeners("actionHandler", data: ["action": action])
            })
        }
        return true
    }

    func configureActionHandler(
        action: String,
        enabled: Bool,
        command: RemoteCommandRegistering,
        handler: @escaping (MPRemoteCommandEvent?) -> MPRemoteCommandHandlerStatus
    ) {
        guard enabled else {
            guard actionTargetTokens[action] != nil else {
                registeredActionEmitters.removeValue(forKey: action)
                return
            }
            removeActionTarget(for: action, command: command)
            return
        }
        enableCommandIfNeeded(command, action: action)
        removeActionTarget(for: action, command: command, replacing: true)
        let token = command.registerTarget(handler: handler)
        actionTargetTokens[action] = token
        #if DEBUG
        testingRemoteCommandTargetSpy?.recordAdd(action: action, token: token)
        #endif
    }

    func configureActionHandler(
        action: String,
        enabled: Bool,
        command: RemoteCommandRegistering,
        emit: @escaping () -> Void
    ) {
        guard enabled else {
            guard actionTargetTokens[action] != nil else {
                registeredActionEmitters.removeValue(forKey: action)
                return
            }
            removeActionTarget(for: action, command: command)
            return
        }
        registeredActionEmitters[action] = emit
        enableCommandIfNeeded(command, action: action)
        if actionTargetTokens[action] != nil {
            return
        }
        let handler: (MPRemoteCommandEvent?) -> MPRemoteCommandHandlerStatus = { [weak self] _ in
            self?.registeredActionEmitters[action]?()
            return .success
        }
        let token = command.registerTarget(handler: handler)
        actionTargetTokens[action] = token
        #if DEBUG
        testingRemoteCommandTargetSpy?.recordAdd(action: action, token: token)
        #endif
    }

    private func enableCommandIfNeeded(_ command: RemoteCommandRegistering, action: String) {
        guard actionTargetTokens[action] == nil, !command.isEnabled else { return }
        commandsEnabledByPlugin.insert(action)
        command.isEnabled = true
    }

    func detachRemoteCommandTarget(from command: RemoteCommandRegistering, token: Any, action: String) {
        command.removeTarget(token)
        #if DEBUG
        testingRemoteCommandRemoveTargetHandler?(action)
        #endif
    }

    func removeActionTarget(for action: String, command: RemoteCommandRegistering, replacing: Bool = false) {
        guard let token = actionTargetTokens.removeValue(forKey: action) else {
            registeredActionEmitters.removeValue(forKey: action)
            return
        }
        detachRemoteCommandTarget(from: command, token: token, action: action)
        if !replacing, commandsEnabledByPlugin.remove(action) != nil {
            command.isEnabled = false
        }
        #if DEBUG
        testingRemoteCommandTargetSpy?.recordRemove(action: action, token: token)
        #endif
        registeredActionEmitters.removeValue(forKey: action)
    }

    func remoteCommandRegistering(for action: String, commandCenter: MPRemoteCommandCenter) -> RemoteCommandRegistering? {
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
        let commandCenter = MPRemoteCommandCenter.shared()
        let registeredActions = Array(actionTargetTokens.keys)
        for action in registeredActions {
            guard let command = remoteCommandRegistering(for: action, commandCenter: commandCenter) else {
                continue
            }
            removeActionTarget(for: action, command: command)
        }
        registeredActionEmitters.removeAll()
    }
}
