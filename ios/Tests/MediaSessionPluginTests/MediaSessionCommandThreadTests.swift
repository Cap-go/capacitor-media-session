import Capacitor
import MediaPlayer
import XCTest
@testable import MediaSessionPlugin

/// MediaPlayer does not document which thread it calls command handlers on. The bridge queue
/// changes the listeners at any time, and registrations change on main.
@MainActor
final class MediaSessionCommandThreadTests: MediaSessionPluginActionHandlerTestCase {
    private final class LocalCommand: RemoteCommandRegistering {
        var isEnabled = false
        func registerTarget(handler: @escaping (MPRemoteCommandEvent?) -> MPRemoteCommandHandlerStatus) -> Any {
            NSObject()
        }
        func removeTarget(_ token: Any?) {}
    }

    /// A listener table that records every access made without the plugin's lock.
    private final class CheckedListeners: NSMutableDictionary {
        private let storage = NSMutableDictionary()
        var lock: NSLock?
        private(set) var accesses = 0
        private(set) var unlocked: [String] = []

        private func check(_ name: String = #function) {
            guard let lock else { return }
            accesses += 1
            if lock.try() {
                unlocked.append(name)
                lock.unlock()
            }
        }

        override var count: Int { storage.count }
        override func object(forKey key: Any) -> Any? {
            check()
            return storage.object(forKey: key)
        }
        override func keyEnumerator() -> NSEnumerator { storage.keyEnumerator() }
        override func setObject(_ object: Any, forKey key: NSCopying) {
            check()
            storage.setObject(object, forKey: key)
        }
        override func removeObject(forKey key: Any) {
            check()
            storage.removeObject(forKey: key)
        }
    }

    private func removal(of listener: CAPPluginCall) -> CAPPluginCall {
        makePluginCall(
            callbackId: "remove-listener", methodName: "removeListener",
            options: ["eventName": "actionHandler", "callbackId": listener.callbackId ?? ""],
            success: { _, _ in }, error: { _ in XCTFail("removeListener failed") }
        )
    }

    private func extraListener() -> CAPPluginCall {
        makePluginCall(
            callbackId: "extra-listener", methodName: "addListener", options: ["eventName": "actionHandler"],
            success: { _, _ in }, error: { _ in XCTFail("Listener failed") }
        )
    }

    func testCommandOffMainIsDeliveredWhileMainIsBlocked() throws {
        registerActionHandler(action: "play")
        let handler = try XCTUnwrap(plugin.actionTargetTokens["play"]?.handler)
        var status: MPRemoteCommandHandlerStatus?
        let done = DispatchGroup()
        DispatchQueue.global().async(group: done) {
            XCTAssertFalse(Thread.isMainThread)
            status = handler(nil)
        }
        // Main does not run its queue here, so a handler that waits for main would never finish.
        XCTAssertEqual(done.wait(timeout: .now() + 10), .success)
        XCTAssertEqual(status, .success)
        XCTAssertEqual(receivedActions.map { $0["action"] as? String }, ["play"])
    }

    func testListenerTableIsOnlyUsedUnderTheLock() throws {
        let bridge = RecordingBridge()
        plugin.bridge = bridge
        let listeners = CheckedListeners()
        plugin.eventListeners = listeners
        addActionHandlerListener()
        registerActionHandler(action: "play")
        let handler = try XCTUnwrap(plugin.actionTargetTokens["play"]?.handler)
        let extra = extraListener()

        listeners.lock = plugin.remoteCommandGenerationLock
        plugin.addListener(extra)
        bridge.saveCall(extra)
        XCTAssertEqual(handler(nil), .success)
        plugin.removeListener(removal(of: extra))
        listeners.lock = nil

        XCTAssertGreaterThanOrEqual(listeners.accesses, 3)
        XCTAssertEqual(listeners.unlocked, [])
        XCTAssertEqual(receivedActions.count, 1)
        XCTAssertEqual(plugin.getListeners("actionHandler")?.count, 1)
    }

    func testCommandsOffMainStayCorrectWhileRegistrationsAndListenersChange() throws {
        let rounds = 2000
        let bridge = RecordingBridge()
        plugin.bridge = bridge
        registerActionHandler(action: "pause")
        let handler = try XCTUnwrap(plugin.actionTargetTokens["pause"]?.handler)
        let extra = extraListener()
        let remove = removal(of: extra)
        var delivered = 0
        let done = DispatchGroup()
        DispatchQueue.global().async(group: done) {
            for _ in 0..<rounds where handler(nil) == .success { delivered += 1 }
        }
        DispatchQueue(label: "bridge").async(group: done) { [plugin] in
            for _ in 0..<rounds {
                plugin.addListener(extra)
                bridge.saveCall(extra)
                plugin.removeListener(remove)
            }
        }
        let command = LocalCommand()
        for _ in 0..<rounds {
            plugin.configureActionHandler(action: "play", enabled: true, command: command)
            plugin.configureActionHandler(action: "play", enabled: false, command: command)
        }
        XCTAssertEqual(done.wait(timeout: .now() + 10), .success)
        XCTAssertEqual(delivered, rounds)
        XCTAssertEqual(receivedActions.count, rounds)
        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertFalse(command.isEnabled)
    }
}
