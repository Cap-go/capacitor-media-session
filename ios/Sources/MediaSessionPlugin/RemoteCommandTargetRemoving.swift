import Foundation
import MediaPlayer

protocol RemoteCommandTargetRemoving: AnyObject {
    func removeTarget(_ token: Any)
}

final class MPRemoteCommandTargetRemover: RemoteCommandTargetRemoving {
    private let command: RemoteCommandRegistering

    init(command: RemoteCommandRegistering) {
        self.command = command
    }

    func removeTarget(_ token: Any) {
        command.removeTarget(token)
    }
}
