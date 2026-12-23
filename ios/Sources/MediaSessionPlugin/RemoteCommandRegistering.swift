import Foundation
import MediaPlayer

protocol RemoteCommandRegistering: AnyObject {
    var isEnabled: Bool { get set }
    func addTarget(handler: @escaping (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus) -> Any
    func removeTarget(_ token: Any)
}

extension MPRemoteCommand: RemoteCommandRegistering {}