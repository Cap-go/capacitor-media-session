import MediaPlayer
import XCTest
@testable import MediaSessionPlugin

@MainActor
final class MediaSessionPluginActionHandlerLifecycleTests: MediaSessionPluginActionHandlerTestCase {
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
        XCTAssertTrue(RemoteCommandTestSupport.invokeHandlers(on: playCommand))
        XCTAssertEqual(receivedActions.count, baseline + 1)

        plugin.testingTearDownAllRemoteCommandTargets()
        let afterTeardown = receivedActions.count
        XCTAssertTrue(RemoteCommandTestSupport.invokeHandlers(on: playCommand))
        XCTAssertEqual(receivedActions.count, afterTeardown)
    }

    func testTeardownRemovesTargetSoRemoteCommandFiresOnceAfterReRegister() throws {
        registerActionHandler(action: "play")
        plugin.testingTearDownAllRemoteCommandTargets()
        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))

        registerActionHandler(action: "play")
        plugin.testingInvokePlayRemoteCommandViaProductionEmitters()
        XCTAssertEqual(receivedActions.count, 1)
        XCTAssertEqual(try XCTUnwrap(receivedActions.last)["action"] as? String, "play")
        XCTAssertEqual(plugin.testingNetAddedPlayRemoteTargets(spy: targetSpy), 1)
    }

    func testDisableReEnableSinglePlayTargetAndDeliveryOnSharedCommand() throws {
        let playCommand = MPRemoteCommandCenter.shared().playCommand
        let hostToken = playCommand.addTarget { _ in .success }
        defer {
            playCommand.removeTarget(hostToken)
        }
        let baselineTargets = RemoteCommandTestSupport.attachedTargetCount(on: playCommand)

        registerActionHandler(action: "play")
        XCTAssertEqual(RemoteCommandTestSupport.attachedTargetCount(on: playCommand), baselineTargets + 1)

        removeActionHandler(action: "play")
        XCTAssertEqual(RemoteCommandTestSupport.attachedTargetCount(on: playCommand), baselineTargets)

        registerActionHandler(action: "play")
        XCTAssertEqual(RemoteCommandTestSupport.attachedTargetCount(on: playCommand), baselineTargets + 1)

        let before = receivedActions.count
        XCTAssertTrue(RemoteCommandTestSupport.invokeHandlers(on: playCommand))
        XCTAssertEqual(receivedActions.count, before + 1)
        XCTAssertTrue(RemoteCommandTestSupport.invokeHandlers(on: playCommand))
        XCTAssertEqual(receivedActions.count, before + 2)
    }

    func testLegacyActionOnlyReplaceDisableReEnableSingleTargetAndDelivery() throws {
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
        let beforeInvoke = receivedActions.count
        plugin.testingInvokePlayRemoteCommandViaProductionEmitters()
        XCTAssertEqual(receivedActions.count, beforeInvoke + 1)
        XCTAssertEqual(try XCTUnwrap(receivedActions.last)["action"] as? String, "play")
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
        let playCommand = MPRemoteCommandCenter.shared().playCommand
        playCommand.isEnabled = false
        let hostToken = playCommand.addTarget { _ in .success }
        defer {
            playCommand.removeTarget(hostToken)
        }
        playCommand.isEnabled = true
        XCTAssertEqual(RemoteCommandTestSupport.attachedTargetCount(on: playCommand), 1)

        registerActionHandler(action: "play")
        XCTAssertTrue(playCommand.isEnabled)
        XCTAssertEqual(RemoteCommandTestSupport.attachedTargetCount(on: playCommand), 2)

        removeActionHandler(action: "play")
        XCTAssertTrue(playCommand.isEnabled)
        XCTAssertEqual(RemoteCommandTestSupport.attachedTargetCount(on: playCommand), 1)
    }
}