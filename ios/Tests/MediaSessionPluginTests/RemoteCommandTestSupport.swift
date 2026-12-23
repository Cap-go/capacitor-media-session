import MediaPlayer
import XCTest
@testable import MediaSessionPlugin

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

enum RemoteCommandTestSupport {
    static func attachedTargetCount(on command: MPRemoteCommand) -> Int {
        (command.value(forKey: "targets") as? [Any])?.count ?? -1
    }

    @discardableResult
    static func invokeHandlers(on command: MPRemoteCommand, file: StaticString = #filePath, line: UInt = #line) -> Bool {
        guard command.isEnabled else {
            XCTFail("MPRemoteCommand.isEnabled is false; cannot invoke handlers", file: file, line: line)
            return false
        }
        let dummyEvent = NSObject()
        let commandSelectors = ["invokeCommandWithEvent:", "invokeWithEvent:"]
        for name in commandSelectors {
            let selector = NSSelectorFromString(name)
            if command.responds(to: selector) {
                _ = command.perform(selector, with: dummyEvent)
                return true
            }
        }
        if let targets = command.value(forKey: "targets") as? [NSObject] {
            let targetSelectors = ["invokeWithEvent:", "performWithEvent:", "invokeCommandWithEvent:"]
            for target in targets {
                for name in targetSelectors {
                    let selector = NSSelectorFromString(name)
                    if target.responds(to: selector) {
                        _ = target.perform(selector, with: dummyEvent)
                        return true
                    }
                }
            }
        }
        XCTFail("No invocable MPRemoteCommand handler entry point on this runtime", file: file, line: line)
        return false
    }
}