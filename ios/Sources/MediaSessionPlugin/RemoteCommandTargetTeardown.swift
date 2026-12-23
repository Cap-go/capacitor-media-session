import Foundation
import MediaPlayer

enum RemoteCommandTargetTeardown {
    static func removeTokens(_ tokensByAction: [String: Any], managedActions: Set<String>) {
        let commandCenter = MPRemoteCommandCenter.shared()
        for (action, token) in tokensByAction {
            guard let command = remoteCommand(for: action, commandCenter: commandCenter) else {
                continue
            }
            #if DEBUG
            let remover = testingRemoverFactory?(command) ?? MPRemoteCommandTargetRemover(command: command)
            #else
            let remover = MPRemoteCommandTargetRemover(command: command)
            #endif
            remover.removeTarget(token)
            if managedActions.contains(action) {
                command.isEnabled = false
            }
        }
    }

    #if DEBUG
    internal static var testingRemoverFactory: ((MPRemoteCommand) -> RemoteCommandTargetRemoving)?
    #endif

    private static func remoteCommand(for action: String, commandCenter: MPRemoteCommandCenter) -> MPRemoteCommand? {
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
}
