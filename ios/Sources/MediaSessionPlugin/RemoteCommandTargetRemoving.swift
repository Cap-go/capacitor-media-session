import Foundation
import MediaPlayer

protocol RemoteCommandTargetRemoving: AnyObject {
    func removeTarget(_ token: Any)
}

final class MPRemoteCommandTargetRemover: RemoteCommandTargetRemoving {
    private let command: MPRemoteCommand

    init(command: MPRemoteCommand) {
        self.command = command
    }

    func removeTarget(_ token: Any) {
        command.removeTarget(token)
    }
}

final class RecordingRemoteCommandTargetRemover: RemoteCommandTargetRemoving {
    private let production: MPRemoteCommandTargetRemover
    private(set) var removeTargetInvocations: [Any] = []

    init(command: MPRemoteCommand) {
        production = MPRemoteCommandTargetRemover(command: command)
    }

    func removeTarget(_ token: Any) {
        removeTargetInvocations.append(token)
        production.removeTarget(token)
    }
}