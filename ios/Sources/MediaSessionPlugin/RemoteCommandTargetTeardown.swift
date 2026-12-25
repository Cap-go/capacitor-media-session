import Foundation
import MediaPlayer

struct RemoteCommandTarget {
    let command: RemoteCommandRegistering
    let registration: UUID
    let token: Any
    #if DEBUG
    let handler: (MPRemoteCommandEvent?) -> MPRemoteCommandHandlerStatus
    #endif

    init(
        command: RemoteCommandRegistering,
        registration: UUID,
        handler: @escaping (MPRemoteCommandEvent?) -> MPRemoteCommandHandlerStatus
    ) {
        self.registration = registration
        self.command = command
        token = command.registerTarget(handler: handler)
        #if DEBUG
        self.handler = handler
        #endif
    }

    func remove() {
        command.removeTarget(token)
        RemoteCommandOwnership.release(command)
    }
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
            target.remove()
        }
    }
}
