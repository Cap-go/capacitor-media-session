import MediaPlayer
import XCTest
@testable import MediaSessionPlugin

final class FakeRemoteCommand: RemoteCommandRegistering {
    var isEnabled: Bool = true
    private var handlers: [AnyHashable: (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus] = [:]
    private(set) var addedTokens: [Any] = []
    private(set) var removedTokens: [Any] = []

    func addTarget(handler: @escaping (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus) -> Any {
        let token = UUID()
        handlers[AnyHashable(token)] = handler
        addedTokens.append(token)
        return token
    }

    func removeTarget(_ token: Any) {
        handlers.removeValue(forKey: AnyHashable(token))
        removedTokens.append(token)
    }

    func invokeRegisteredHandlers(file: StaticString = #filePath, line: UInt = #line) {
        guard isEnabled else {
            XCTFail("FakeRemoteCommand.isEnabled is false", file: file, line: line)
            return
        }
        guard !handlers.isEmpty else {
            XCTFail("FakeRemoteCommand has no registered handlers to invoke", file: file, line: line)
            return
        }
        let event = unsafeBitCast(NSObject(), to: MPRemoteCommandEvent.self)
        for handler in handlers.values {
            _ = handler(event)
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
        command.removeTarget(token)
        removeTargetInvocations.append(token)
    }
}