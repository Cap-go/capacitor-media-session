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
            configureActionHandler(
                action: action,
                enabled: enabled,
                command: commandCenter.playCommand,
                emit: { [weak self] in
                    self?.notifyListeners("actionHandler", data: ["action": "play"])
                }
            )
        case "pause":
            configureActionHandler(
                action: action,
                enabled: enabled,
                command: commandCenter.pauseCommand,
                emit: { [weak self] in
                    self?.notifyListeners("actionHandler", data: ["action": "pause"])
                }
            )
        case "nexttrack":
            configureActionHandler(
                action: action,
                enabled: enabled,
                command: commandCenter.nextTrackCommand,
                emit: { [weak self] in
                    self?.notifyListeners("actionHandler", data: ["action": "nexttrack"])
                }
            )
        case "previoustrack":
            configureActionHandler(
                action: action,
                enabled: enabled,
                command: commandCenter.previousTrackCommand,
                emit: { [weak self] in
                    self?.notifyListeners("actionHandler", data: ["action": "previoustrack"])
                }
            )
        case "seekforward":
            configureActionHandler(
                action: action,
                enabled: enabled,
                command: commandCenter.skipForwardCommand,
                emit: { [weak self] in
                    self?.notifyListeners("actionHandler", data: ["action": "seekforward"])
                }
            )
        case "seekbackward":
            configureActionHandler(
                action: action,
                enabled: enabled,
                command: commandCenter.skipBackwardCommand,
                emit: { [weak self] in
                    self?.notifyListeners("actionHandler", data: ["action": "seekbackward"])
                }
            )
        case "stop":
            configureActionHandler(
                action: action,
                enabled: enabled,
                command: commandCenter.stopCommand,
                emit: { [weak self] in
                    self?.notifyListeners("actionHandler", data: ["action": "stop"])
                }
            )
        case "seekto":
            configureActionHandler(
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
            return false
        }
        return true
    }

    func configureActionHandler(
        action: String,
        enabled: Bool,
        command: MPRemoteCommand,
        handler: @escaping (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus
    ) {
        guard enabled else {
            removeActionTarget(for: action, command: command)
            disableRemoteCommandIfNoTargetsRemain(command)
            return
        }
        removeActionTarget(for: action, command: command)
        registeredActionEmitters.removeValue(forKey: action)
        markRemoteCommandEnabledIfNeeded(for: action, command: command)
        let token = command.addTarget(handler: handler)
        actionTargetTokens[action] = token
        #if DEBUG
        testingRemoteCommandTargetSpy?.recordAdd(action: action, token: token)
        #endif
    }

    func configureActionHandler(
        action: String,
        enabled: Bool,
        command: MPRemoteCommand,
        emit: @escaping () -> Void
    ) {
        guard enabled else {
            removeActionTarget(for: action, command: command)
            disableRemoteCommandIfNoTargetsRemain(command)
            return
        }
        registeredActionEmitters[action] = emit
        if actionTargetTokens[action] != nil {
            markRemoteCommandEnabledIfNeeded(for: action, command: command)
            return
        }
        markRemoteCommandEnabledIfNeeded(for: action, command: command)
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

    func markRemoteCommandEnabledIfNeeded(for action: String, command: MPRemoteCommand) {
        if command.isEnabled == false {
            command.isEnabled = true
        }
    }

    func disableRemoteCommandIfNoTargetsRemain(_ command: MPRemoteCommand) {
        guard attachedTargetCount(on: command) == 0 else {
            return
        }
        command.isEnabled = false
    }

    func attachedTargetCount(on command: MPRemoteCommand) -> Int {
        (command.value(forKey: "targets") as? [Any])?.count ?? 0
    }

    func detachRemoteCommandTarget(from command: MPRemoteCommand, token: Any, action: String) {
        let remover = remoteCommandTargetRemover(for: command)
        remover.removeTarget(token)
        #if DEBUG
        testingRemoteCommandRemoveTargetHandler?(action)
        #endif
    }

    func removeActionTarget(for action: String, command: MPRemoteCommand) {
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
            guard let command = remoteCommand(for: action, commandCenter: commandCenter) else {
                continue
            }
            removeActionTarget(for: action, command: command)
            disableRemoteCommandIfNoTargetsRemain(command)
        }
        registeredActionEmitters.removeAll()
    }
}