import Foundation
import MediaPlayer

struct RemoteCommandTarget {
    let command: RemoteCommandRegistering
    let token: Any
}

// Registration, removal and deferred deinit teardown all run on the main queue.
enum RemoteCommandOwnership {
    private static var owners: [ObjectIdentifier: (count: Int, enabledByPlugin: Bool)] = [:]

    static func acquire(_ command: RemoteCommandRegistering) {
        let key = ObjectIdentifier(command)
        if owners[key] != nil {
            owners[key]?.count += 1
            return
        }
        let enabledByPlugin = !command.isEnabled
        owners[key] = (1, enabledByPlugin)
        if enabledByPlugin {
            command.isEnabled = true
        }
    }

    static func release(_ command: RemoteCommandRegistering) {
        let key = ObjectIdentifier(command)
        guard var owner = owners[key] else { return }
        owner.count -= 1
        if owner.count > 0 {
            owners[key] = owner
            return
        }
        owners.removeValue(forKey: key)
        if owner.enabledByPlugin && command.isEnabled {
            command.isEnabled = false
        }
    }
}

enum RemoteCommandTargetTeardown {
    static func removeTokens(_ tokensByAction: [String: RemoteCommandTarget]) {
        for target in tokensByAction.values {
            let command = target.command
            #if DEBUG
            let remover = (command as? MPRemoteCommand).flatMap { testingRemoverFactory?($0) }
                ?? MPRemoteCommandTargetRemover(command: command)
            #else
            let remover = MPRemoteCommandTargetRemover(command: command)
            #endif
            remover.removeTarget(target.token)
            RemoteCommandOwnership.release(command)
        }
    }

    #if DEBUG
    internal static var testingRemoverFactory: ((MPRemoteCommand) -> RemoteCommandTargetRemoving)?
    #endif
}
