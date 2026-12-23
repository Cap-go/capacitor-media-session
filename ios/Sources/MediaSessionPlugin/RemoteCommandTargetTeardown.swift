import Foundation
import MediaPlayer

enum RemoteCommandTargetTeardown {
    internal static var testingRemoverFactory: ((MPRemoteCommand) -> RemoteCommandTargetRemoving)?

    static func removeTokens(_ tokensByAction: [String: Any]) {
        let commandCenter = MPRemoteCommandCenter.shared()
        for (action, token) in tokensByAction {
            guard let command = remoteCommand(for: action, commandCenter: commandCenter) else {
                continue
            }
            let remover = testingRemoverFactory?(command) ?? MPRemoteCommandTargetRemover(command: command)
            remover.removeTarget(token)
        }
    }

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