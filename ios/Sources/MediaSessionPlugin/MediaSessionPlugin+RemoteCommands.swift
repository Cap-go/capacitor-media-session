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
            guard generationAtEnqueue == self.remoteCommandConfigurationGeneration else {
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

        switch action {
        case "play":
            guard let command = remoteCommandRegistering(for: action, commandCenter: commandCenter) else {
                call.reject("Unsupported action: \(action)")
                return false
            }
            configureActionHandler(
                action: action,
                enabled: enabled,
                command: command,
                emit: { [weak self] in
                    self?.notifyListeners("actionHandler", data: ["action": "play"])
                }
            )
        case "pause":
            guard let command = remoteCommandRegistering(for: action, commandCenter: commandCenter) else {
                call.reject("Unsupported action: \(action)")
                return false
            }
            configureActionHandler(
                action: action,
                enabled: enabled,
                command: command,
                emit: { [weak self] in
                    self?.notifyListeners("actionHandler", data: ["action": "pause"])
                }
            )
        case "nexttrack":
            guard let command = remoteCommandRegistering(for: action, commandCenter: commandCenter) else {
                call.reject("Unsupported action: \(action)")
                return false
            }
            configureActionHandler(
                action: action,
                enabled: enabled,
                command: command,
                emit: { [weak self] in
                    self?.notifyListeners("actionHandler", data: ["action": "nexttrack"])
                }
            )
        case "previoustrack":
            guard let command = remoteCommandRegistering(for: action, commandCenter: commandCenter) else {
                call.reject("Unsupported action: \(action)")
                return false
            }
            configureActionHandler(
                action: action,
                enabled: enabled,
                command: command,
                emit: { [weak self] in
                    self?.notifyListeners("actionHandler", data: ["action": "previoustrack"])
                }
            )
        case "seekforward":
            guard let command = remoteCommandRegistering(for: action, commandCenter: commandCenter) else {
                call.reject("Unsupported action: \(action)")
                return false
            }
            configureActionHandler(
                action: action,
                enabled: enabled,
                command: command,
                emit: { [weak self] in
                    self?.notifyListeners("actionHandler", data: ["action": "seekforward"])
                }
            )
        case "seekbackward":
            guard let command = remoteCommandRegistering(for: action, commandCenter: commandCenter) else {
                call.reject("Unsupported action: \(action)")
                return false
            }
            configureActionHandler(
                action: action,
                enabled: enabled,
                command: command,
                emit: { [weak self] in
                    self?.notifyListeners("actionHandler", data: ["action": "seekbackward"])
                }
            )
        case "stop":
            guard let command = remoteCommandRegistering(for: action, commandCenter: commandCenter) else {
                call.reject("Unsupported action: \(action)")
                return false
            }
            configureActionHandler(
                action: action,
                enabled: enabled,
                command: command,
                emit: { [weak self] in
                    self?.notifyListeners("actionHandler", data: ["action": "stop"])
                }
            )
        case "seekto":
            guard let command = remoteCommandRegistering(for: action, commandCenter: commandCenter) else {
                call.reject("Unsupported action: \(action)")
                return false
            }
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
        default:
            call.reject("Unsupported action: \(action)")
            return false
        }
        return true
    }

    func configureActionHandler(
        action: String,
        enabled: Bool,
        command: RemoteCommandRegistering,
        handler: @escaping (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus
    ) {
        guard enabled else {
            guard actionTargetTokens[action] != nil else {
                registeredActionEmitters.removeValue(forKey: action)
                return
            }
            removeActionTarget(for: action, command: command)
            restoreRemoteCommandEnabledStateIfNeeded(action: action, command: command)
            return
        }
        removeActionTarget(for: action, command: command)
        registeredActionEmitters.removeValue(forKey: action)
        noteRemoteCommandBeforePluginRegistration(action: action, command: command)
        let token = command.addTarget(handler: handler)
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
            restoreRemoteCommandEnabledStateIfNeeded(action: action, command: command)
            return
        }
        registeredActionEmitters[action] = emit
        if actionTargetTokens[action] != nil {
            noteRemoteCommandBeforePluginRegistration(action: action, command: command)
            return
        }
        noteRemoteCommandBeforePluginRegistration(action: action, command: command)
        let handler: (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus = { [weak self] _ in
            self?.registeredActionEmitters[action]?()
            return .success
        }
        let token = command.addTarget(handler: handler)
        actionTargetTokens[action] = token
        #if DEBUG
        testingRemoteCommandTargetSpy?.recordAdd(action: action, token: token)
        #endif
    }

    func noteRemoteCommandBeforePluginRegistration(action: String, command: RemoteCommandRegistering) {
        guard remoteCommandWasEnabledBeforePlugin[action] == nil else {
            if !command.isEnabled {
                command.isEnabled = true
            }
            return
        }
        let wasEnabled = command.isEnabled
        remoteCommandWasEnabledBeforePlugin[action] = wasEnabled
        if wasEnabled {
            pluginEnabledRemoteCommand[action] = false
            return
        }
        command.isEnabled = true
        pluginEnabledRemoteCommand[action] = true
    }

    func restoreRemoteCommandEnabledStateIfNeeded(action: String, command: RemoteCommandRegistering) {
        guard actionTargetTokens[action] == nil else {
            return
        }
        if pluginEnabledRemoteCommand[action] == true {
            command.isEnabled = remoteCommandWasEnabledBeforePlugin[action] ?? false
        }
        remoteCommandWasEnabledBeforePlugin.removeValue(forKey: action)
        pluginEnabledRemoteCommand.removeValue(forKey: action)
    }

    func detachRemoteCommandTarget(from command: RemoteCommandRegistering, token: Any, action: String) {
        command.removeTarget(token)
        #if DEBUG
        testingRemoteCommandRemoveTargetHandler?(action)
        #endif
    }

    func removeActionTarget(for action: String, command: RemoteCommandRegistering) {
        guard let token = actionTargetTokens.removeValue(forKey: action) else {
            registeredActionEmitters.removeValue(forKey: action)
            return
        }
        detachRemoteCommandTarget(from: command, token: token, action: action)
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
        bumpRemoteCommandConfigurationGeneration()
        let commandCenter = MPRemoteCommandCenter.shared()
        let registeredActions = Array(actionTargetTokens.keys)
        for action in registeredActions {
            guard let command = remoteCommandRegistering(for: action, commandCenter: commandCenter) else {
                continue
            }
            removeActionTarget(for: action, command: command)
            restoreRemoteCommandEnabledStateIfNeeded(action: action, command: command)
        }
        registeredActionEmitters.removeAll()
    }
}