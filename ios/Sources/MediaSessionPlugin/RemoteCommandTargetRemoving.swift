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