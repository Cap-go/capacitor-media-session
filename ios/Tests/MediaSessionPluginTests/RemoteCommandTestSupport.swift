import MediaPlayer
import XCTest
@testable import MediaSessionPlugin

// Forward to the shared command and retain just the handlers installed through this adapter.
// MediaPlayer has no public API to enumerate or fire a command's targets.
final class RecordingRemoteCommand: RemoteCommandRegistering {
    private let command: MPRemoteCommand
    private(set) var enabledWrites = 0
    var isEnabled: Bool {
        get { command.isEnabled }
        set {
            enabledWrites += 1
            command.isEnabled = newValue
        }
    }
    private var handlers: [ObjectIdentifier: (MPRemoteCommandEvent?) -> MPRemoteCommandHandlerStatus] = [:]
    private(set) var addedTokens: [Any] = []
    private(set) var removedTokens: [Any] = []

    init(_ command: MPRemoteCommand) {
        self.command = command
    }

    func registerTarget(handler: @escaping (MPRemoteCommandEvent?) -> MPRemoteCommandHandlerStatus) -> Any {
        let token = command.addTarget(handler: handler)
        handlers[ObjectIdentifier(token as AnyObject)] = handler
        addedTokens.append(token)
        return token
    }

    func removeTarget(_ token: Any?) {
        guard let token = token else {
            XCTFail("Must remove a specific target")
            return
        }
        command.removeTarget(token)
        handlers.removeValue(forKey: ObjectIdentifier(token as AnyObject))
        removedTokens.append(token)
    }

    func invokeRegisteredHandlers(file: StaticString = #filePath, line: UInt = #line) {
        guard isEnabled else {
            XCTFail("RecordingRemoteCommand.isEnabled is false", file: file, line: line)
            return
        }
        guard !handlers.isEmpty else {
            XCTFail("RecordingRemoteCommand has no registered handlers to invoke", file: file, line: line)
            return
        }
        for handler in handlers.values {
            XCTAssertEqual(handler(nil), .success, file: file, line: line)
        }
    }

    var liveHandlerCount: Int {
        handlers.count
    }
}

final class RecordingRemoteCommandTargetRemover: RemoteCommandTargetRemoving {
    private let command: MPRemoteCommand
    private(set) var removeTargetInvocations: [Any] = []

    init(command: MPRemoteCommand) {
        self.command = command
    }

    func removeTarget(_ token: Any) {
        MPRemoteCommandTargetRemover(command: command).removeTarget(token)
        removeTargetInvocations.append(token)
    }
}
