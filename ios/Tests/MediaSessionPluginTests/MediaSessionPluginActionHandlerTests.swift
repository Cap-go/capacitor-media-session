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
        plugin.testingRemoteCommandTargetRemoverFactory = nil
        RemoteCommandTargetTeardown.testingRemoverFactory = nil
        plugin.eventListeners = NSMutableDictionary()
        addActionHandlerListener()
    }

    override func tearDown() {
        RemoteCommandTargetTeardown.testingRemoverFactory = nil
        plugin.testingRemoteCommandTargetRemoverFactory = nil
        super.tearDown()
    }

    func testInitialRegistrationDeliversViaSharedPlayCommand() {
        registerActionHandler(action: "play")
        XCTAssertEqual(receivedActions.count, 0)
        RemoteCommandTestSupport.invokeHandlers(on: MPRemoteCommandCenter.shared().playCommand)
        XCTAssertEqual(receivedActions.count, 1)
        XCTAssertEqual(XCTUnwrap(receivedActions.last)?["action"] as? String, "play")
    }

    func testPlayAndPauseRemoteCommandsReachActionHandlerListener() {
        registerActionHandler(action: "play")
        registerActionHandler(action: "pause")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("pause"))

        plugin.testingInvokeRemoteCommand("play")
        plugin.testingInvokeRemoteCommand("pause")

        XCTAssertEqual(receivedActions.count, 2)
        XCTAssertEqual(XCTUnwrap(receivedActions.first)?["action"] as? String, "play")
        XCTAssertEqual(receivedActions[1]["action"] as? String, "pause")
    }

    func testReplacedHandlerIsTheOnlyOneThatFires() {
        registerActionHandler(action: "play")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
        let afterFirstRegistration = receivedActions.count
        XCTAssertEqual(targetSpy.addedTargets.count, 1)

        registerActionHandler(action: "play")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.addedTargets.count, 1)
        XCTAssertEqual(targetSpy.removedTargets.count, 0)
        XCTAssertEqual(plugin.testingNetAddedPlayRemoteTargets(spy: targetSpy), 1)

        plugin.testingInvokePlayRemoteCommandViaProductionEmitters()

        XCTAssertEqual(afterFirstRegistration, 0)
        XCTAssertEqual(receivedActions.count, 1)
        XCTAssertEqual(XCTUnwrap(receivedActions.last)?["action"] as? String, "play")
    }

    func testDisableWithoutRegistrationDoesNotDisablePlayCommand() {
        let commandCenter = MPRemoteCommandCenter.shared()
        commandCenter.playCommand.isEnabled = true

        removeActionHandler(action: "play")

        XCTAssertTrue(commandCenter.playCommand.isEnabled)
        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))
    }

    func testTeardownRemovesRemoteCommandTargets() {
        var recordingRemover: RecordingRemoteCommandTargetRemover!
        plugin.testingRemoteCommandTargetRemoverFactory = { command in
            recordingRemover = RecordingRemoteCommandTargetRemover(command: command)
            return recordingRemover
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
        XCTAssertEqual(recordingRemover.removeTargetInvocations.count, 1)
        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.removedTargets.count, 1)
        XCTAssertEqual(targetSpy.removedTargets.last?.action, "play")
        plugin.testingInvokePlayRemoteCommandViaProductionEmitters()
        XCTAssertTrue(receivedActions.isEmpty)
    }

    func testTeardownPreventsPlayCommandDeliveryThroughSharedCenter() {
        let playCommand = MPRemoteCommandCenter.shared().playCommand
        registerActionHandler(action: "play")
        let baseline = receivedActions.count
        RemoteCommandTestSupport.invokeHandlers(on: playCommand)
        XCTAssertEqual(receivedActions.count, baseline + 1)

        plugin.testingTearDownAllRemoteCommandTargets()
        let afterTeardown = receivedActions.count
        RemoteCommandTestSupport.invokeHandlers(on: playCommand)
        XCTAssertEqual(receivedActions.count, afterTeardown)
    }

    func testTeardownRemovesTargetSoRemoteCommandFiresOnceAfterReRegister() {
        registerActionHandler(action: "play")
        plugin.testingTearDownAllRemoteCommandTargets()
        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))

        registerActionHandler(action: "play")
        plugin.testingInvokePlayRemoteCommandViaProductionEmitters()
        XCTAssertEqual(receivedActions.count, 1)
        XCTAssertEqual(XCTUnwrap(receivedActions.last)?["action"] as? String, "play")
        XCTAssertEqual(plugin.testingNetAddedPlayRemoteTargets(spy: targetSpy), 1)
    }

    func testLegacyActionOnlyReplaceDisableReEnableSingleTargetAndDelivery() {
        registerLegacyActionHandler(action: "play")
        XCTAssertEqual(targetSpy.addedTargets.count, 1)
        registerLegacyActionHandler(action: "play")
        XCTAssertEqual(targetSpy.addedTargets.count, 1)
        removeActionHandler(action: "play")
        XCTAssertEqual(targetSpy.removedTargets.count, 1)
        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))
        registerLegacyActionHandler(action: "play")
        XCTAssertEqual(targetSpy.addedTargets.count, 2)
        XCTAssertEqual(plugin.testingNetAddedPlayRemoteTargets(spy: targetSpy), 1)
        receivedActions = []
        plugin.testingInvokePlayRemoteCommandViaProductionEmitters()
        XCTAssertEqual(receivedActions.count, 1)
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

    func testQueuedRegistrationIsDroppedAfterTeardownBeforeMainBlockRuns() {
        assertQueuedRegistrationDroppedAfterTeardown(tearDownBeforeMainApply: false)
    }

    func testQueuedRegistrationIsDroppedWhenTeardownRunsOnMainBeforeApply() {
        assertQueuedRegistrationDroppedAfterTeardown(tearDownBeforeMainApply: true)
    }

    private func assertQueuedRegistrationDroppedAfterTeardown(tearDownBeforeMainApply: Bool) {
        let enqueuedOnBridge = expectation(description: "setActionHandler enqueued on background after main async scheduled")
        let settled = expectation(description: "setActionHandler promise settled after stale generation drop")
        plugin.testingSetActionHandlerDidEnqueueHandler = { [weak plugin] in
            if !tearDownBeforeMainApply {
                plugin?.testingTearDownAllRemoteCommandTargets()
            }
            enqueuedOnBridge.fulfill()
        }
        plugin.testingWillApplySetActionHandlerOnMain = { [weak plugin] _ in
            if tearDownBeforeMainApply {
                plugin?.testingTearDownAllRemoteCommandTargets()
            }
        }
        let call = makePluginCall(
            callbackId: "queued-play-registration-\(tearDownBeforeMainApply)",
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
        drainMainQueue()
        wait(for: [settled], timeout: 1)
        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.addedTargets.filter { $0.action == "play" }.count, 0)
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

    func testBackgroundPluginReleaseRemovesRemoteTargetsOnMain() {
        let commandCenter = MPRemoteCommandCenter.shared()
        let playCommand = commandCenter.playCommand
        var recordingRemover: RecordingRemoteCommandTargetRemover!
        RemoteCommandTargetTeardown.testingRemoverFactory = { command in
            recordingRemover = RecordingRemoteCommandTargetRemover(command: command)
            return recordingRemover
        }
        var backgroundPlugin: MediaSessionPlugin? = MediaSessionPlugin()
        backgroundPlugin?.testingRemoteCommandTargetSpy = targetSpy
        backgroundPlugin?.eventListeners = NSMutableDictionary()
        XCTAssertNotNil(backgroundPlugin)

        let registered = expectation(description: "registered on main")
        let call = makePluginCall(
            callbackId: "bg-release-play",
            methodName: "setActionHandler",
            options: ["action": "play", "enabled": true],
            success: { _, _ in registered.fulfill() },
            error: { _ in XCTFail("setActionHandler failed") }
        )
        backgroundPlugin?.setActionHandler(call)
        wait(for: [registered], timeout: 1)
        XCTAssertTrue(backgroundPlugin?.testingHasRegisteredRemoteTarget("play") ?? false)

        let released = expectation(description: "released on background")
        DispatchQueue.global(qos: .userInitiated).async {
            backgroundPlugin = nil
            released.fulfill()
        }
        wait(for: [released], timeout: 1)
        drainMainQueue()

        XCTAssertEqual(recordingRemover.removeTargetInvocations.count, 1)
        _ = playCommand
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

    private func registerLegacyActionHandler(action: String) {
        let settled = expectation(description: "legacy register \(action)")
        let call = makePluginCall(
            callbackId: "legacy-set-action-\(action)-\(UUID().uuidString)",
            methodName: "setActionHandler",
            options: ["action": action],
            success: { _, _ in
                settled.fulfill()
            },
            error: { _ in
                XCTFail("legacy setActionHandler failed for \(action)")
                settled.fulfill()
            }
        )
        plugin.setActionHandler(call)
        wait(for: [settled], timeout: 1)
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
        wait(for: [settled], timeout: 1)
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
        wait(for: [settled], timeout: 1)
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