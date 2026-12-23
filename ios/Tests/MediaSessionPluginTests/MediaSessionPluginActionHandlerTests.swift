import Capacitor
import MediaPlayer
import XCTest
@testable import MediaSessionPlugin

@MainActor
final class MediaSessionPluginActionHandlerTests: XCTestCase {
    private var plugin: MediaSessionPlugin!
    private var receivedActions: [[String: Any]] = []

    private var targetSpy: MediaSessionPlugin.TestingRemoteCommandTargetSpy!

    override func setUp() {
        super.setUp()
        receivedActions = []
        plugin = MediaSessionPlugin()
        targetSpy = MediaSessionPlugin.TestingRemoteCommandTargetSpy()
        plugin.testingRemoteCommandTargetSpy = targetSpy
        plugin.testingResetProductionRemoveTargetCount()
        plugin.eventListeners = NSMutableDictionary()
        addActionHandlerListener()
    }

    func testPlayAndPauseRemoteCommandsReachActionHandlerListener() {
        registerActionHandler(action: "play")
        registerActionHandler(action: "pause")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("pause"))

        plugin.testingInvokeRemoteCommand("play")
        plugin.testingInvokeRemoteCommand("pause")

        XCTAssertEqual(receivedActions.count, 2)
        XCTAssertEqual(receivedActions[0]["action"] as? String, "play")
        XCTAssertEqual(receivedActions[1]["action"] as? String, "pause")
    }

    func testReplacedHandlerIsTheOnlyOneThatFires() {
        registerActionHandler(action: "play")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
        let afterFirstRegistration = receivedActions.count
        let addsAfterFirst = targetSpy.addedTargets.count

        registerActionHandler(action: "play")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.removedTargets.count, 1)
        XCTAssertEqual(targetSpy.removedTargets.last?.action, "play")
        XCTAssertEqual(targetSpy.addedTargets.count, addsAfterFirst + 1)
        plugin.testingInvokeRemoteCommand("play")

        XCTAssertEqual(afterFirstRegistration, 0)
        XCTAssertEqual(receivedActions.count, 1)
        XCTAssertEqual(receivedActions.last?["action"] as? String, "play")
    }

    func testDisableWithoutRegistrationDoesNotDisablePlayCommand() {
        let commandCenter = MPRemoteCommandCenter.shared()
        commandCenter.playCommand.isEnabled = true

        removeActionHandler(action: "play")

        XCTAssertTrue(commandCenter.playCommand.isEnabled)
        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))
    }

    func testTeardownRemovesRemoteCommandTargets() {
        plugin.testingRemoteCommandRemoveTargetImpl = { command, token in
            command.removeTarget(token)
        }
        var removeTargetInvocations = 0
        plugin.testingRemoteCommandRemoveTargetHandler = { action in
            XCTAssertEqual(action, "play")
            removeTargetInvocations += 1
        }
        registerActionHandler(action: "play")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.addedTargets.count, 1)

        plugin.testingTearDownAllRemoteCommandTargets()

        XCTAssertEqual(removeTargetInvocations, 1)
        XCTAssertEqual(plugin.testingRecordedProductionRemoveTargetCount, 0)
        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.removedTargets.count, 1)
        XCTAssertEqual(targetSpy.removedTargets.last?.action, "play")
        plugin.testingInvokeRemoteCommand("play")
        XCTAssertTrue(receivedActions.isEmpty)
    }

    func testTeardownUsesProductionRemoveTargetWhenSeamUnset() {
        plugin.testingRemoteCommandRemoveTargetImpl = nil
        registerActionHandler(action: "play")
        plugin.testingTearDownAllRemoteCommandTargets()
        XCTAssertEqual(plugin.testingRecordedProductionRemoveTargetCount, 1)
        XCTAssertTrue(plugin.testingProductionRemoveTargetPerformed)
        XCTAssertEqual(targetSpy.removedTargets.count, 1)
    }

    func testTeardownDoesNotDisableSharedPlayCommandAfterExternalEnable() {
        let commandCenter = MPRemoteCommandCenter.shared()
        commandCenter.playCommand.isEnabled = false

        registerActionHandler(action: "play")
        XCTAssertTrue(commandCenter.playCommand.isEnabled)

        commandCenter.playCommand.isEnabled = true
        plugin.testingTearDownAllRemoteCommandTargets()

        XCTAssertTrue(commandCenter.playCommand.isEnabled)
    }

    func testQueuedRegistrationIsDroppedAfterTeardown() {
        let enqueuedOnBridge = expectation(description: "setActionHandler enqueued")
        let settled = expectation(description: "setActionHandler after teardown")
        plugin.testingSetActionHandlerDidEnqueueHandler = {
            enqueuedOnBridge.fulfill()
        }
        let call = makePluginCall(
            callbackId: "queued-play-registration",
            methodName: "setActionHandler",
            options: ["action": "play", "enabled": true],
            success: { _, _ in
                settled.fulfill()
            },
            error: { _ in
                XCTFail("setActionHandler failed")
                settled.fulfill()
            }
        )
        DispatchQueue.global(qos: .userInitiated).async { [plugin] in
            plugin?.setActionHandler(call)
        }
        wait(for: [enqueuedOnBridge], timeout: 1)
        plugin.testingTearDownAllRemoteCommandTargets()
        drainMainQueue()
        wait(for: [settled], timeout: 1)
        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))
    }

    func testBridgeResetRemoveAllListenersTearsDownRemoteTargets() {
        registerActionHandler(action: "pause")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("pause"))
        let call = makePluginCall(
            callbackId: "remove-all-listeners",
            methodName: "removeAllListeners",
            options: [:],
            success: { _, _ in },
            error: { _ in XCTFail("removeAllListeners failed") }
        )

        plugin.testingSimulateBridgeResetRemoveAllListeners(call)

        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("pause"))
        plugin.testingInvokeRemoteCommand("pause")
        XCTAssertTrue(receivedActions.isEmpty)
    }

    func testUnregisterDoesNotDisableSharedPlayCommand() {
        let commandCenter = MPRemoteCommandCenter.shared()
        commandCenter.playCommand.isEnabled = false

        registerActionHandler(action: "play")
        XCTAssertTrue(commandCenter.playCommand.isEnabled)

        commandCenter.playCommand.isEnabled = true
        removeActionHandler(action: "play")
        XCTAssertTrue(commandCenter.playCommand.isEnabled)
    }

    func testUnsupportedActionRejectsWithoutResolving() {
        var didResolve = false
        var didReject = false
        let call = makePluginCall(
            callbackId: "unsupported-action",
            methodName: "setActionHandler",
            options: ["action": "not-a-real-action", "enabled": true],
            success: { _, _ in
                didResolve = true
            },
            error: { _ in
                didReject = true
            }
        )
        plugin.setActionHandler(call)
        drainMainQueue()
        XCTAssertTrue(didReject)
        XCTAssertFalse(didResolve)
    }

    func testRemovedHandlerDoesNotFire() {
        registerActionHandler(action: "play")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.addedTargets.count, 1)
        removeActionHandler(action: "play")
        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.removedTargets.count, 1)
        XCTAssertEqual(targetSpy.removedTargets.last?.action, "play")

        plugin.testingInvokeRemoteCommand("play")

        XCTAssertTrue(receivedActions.isEmpty)
    }

    private func addActionHandlerListener() {
        let listenerCall = makePluginCall(
            callbackId: "action-handler-test-listener",
            methodName: "addListener",
            options: ["eventName": "actionHandler"],
            success: { result, _ in
                guard let payload = result?.data as? [String: Any] else {
                    return
                }
                self.receivedActions.append(payload)
            },
            error: { _ in
                XCTFail("actionHandler listener failed")
            }
        )
        plugin.addListener(listenerCall)
    }

    private func registerActionHandler(action: String) {
        let settled = expectation(description: "register \(action)")
        let call = makePluginCall(
            callbackId: "set-action-\(action)-\(UUID().uuidString)",
            methodName: "setActionHandler",
            options: ["action": action, "enabled": true],
            success: { _, _ in
                settled.fulfill()
            },
            error: { _ in
                XCTFail("setActionHandler failed for \(action)")
                settled.fulfill()
            }
        )
        plugin.setActionHandler(call)
        wait(for: [settled], timeout: 5)
    }

    private func removeActionHandler(action: String) {
        let settled = expectation(description: "remove \(action)")
        let call = makePluginCall(
            callbackId: "remove-action-\(action)",
            methodName: "setActionHandler",
            options: ["action": action, "enabled": false],
            success: { _, _ in
                settled.fulfill()
            },
            error: { _ in
                XCTFail("removeActionHandler failed for \(action)")
                settled.fulfill()
            }
        )
        plugin.setActionHandler(call)
        wait(for: [settled], timeout: 5)
    }

    private func drainMainQueue() {
        let drained = expectation(description: "main queue drained")
        DispatchQueue.main.async {
            drained.fulfill()
        }
        wait(for: [drained], timeout: 1)
    }

    private func makePluginCall(
        callbackId: String,
        methodName: String,
        options: [String: Any],
        success: @escaping CAPPluginCallSuccessHandler,
        error: @escaping CAPPluginCallErrorHandler
    ) -> CAPPluginCall {
        guard
            let call = CAPPluginCall(
                callbackId: callbackId,
                methodName: methodName,
                options: options,
                success: success,
                error: error
            )
        else {
            XCTFail("Failed to create CAPPluginCall for \(methodName)")
            fatalError("CAPPluginCall init returned nil")
        }
        return call
    }
}