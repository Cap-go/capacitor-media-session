import Foundation
import MediaPlayer

enum RemoteCommandTargetRemovalTelemetry {
    static var productionRemoveTargetCount: Int = 0

    static func resetProductionRemoveTargetCountForTesting() {
        productionRemoveTargetCount = 0
    }
}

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
        RemoteCommandTargetRemovalTelemetry.productionRemoveTargetCount += 1
    }
}

final class RecordingRemoteCommandTargetRemover: RemoteCommandTargetRemoving {
    private let production: MPRemoteCommandTargetRemover
    private(set) var removeTargetInvocations: [Any] = []

    init(command: MPRemoteCommand) {
        production = MPRemoteCommandTargetRemover(command: command)
    }

    func removeTarget(_ token: Any) {
        production.removeTarget(token)
        removeTargetInvocations.append(token)
    }
}