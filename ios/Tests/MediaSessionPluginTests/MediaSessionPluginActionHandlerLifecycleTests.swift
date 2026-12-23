import MediaPlayer
import XCTest
@testable import MediaSessionPlugin

@MainActor
final class MediaSessionPluginActionHandlerLifecycleTests: MediaSessionPluginActionHandlerTestCase {
    func testTeardownRemovesRemoteCommandTargets() {
        registerActionHandler(action: "play")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.addedTargets.count, 1)

        plugin.testingTearDownAllRemoteCommandTargets()

        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.removedTargets.count, 1)
        XCTAssertEqual(fakePlayCommand.removedTokens.count, 1)
        plugin.testingInvokePlayRemoteCommandViaProductionEmitters()
        XCTAssertTrue(receivedActions.isEmpty)
    }

    func testTeardownPreventsPlayCommandDeliveryThroughFakeAdapter() {
        registerActionHandler(action: "play")
        let baseline = receivedActions.count
        fakePlayCommand.invokeRegisteredHandlers()
        XCTAssertEqual(receivedActions.count, baseline + 1)

        plugin.testingTearDownAllRemoteCommandTargets()
        let afterTeardown = receivedActions.count
        plugin.testingInvokePlayRemoteCommandViaProductionEmitters()
        XCTAssertEqual(receivedActions.count, afterTeardown)
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 0)
    }

    func testTeardownRemovesTargetSoRemoteCommandFiresOnceAfterReRegister() throws {
        registerActionHandler(action: "play")
        plugin.testingTearDownAllRemoteCommandTargets()
        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))

        registerActionHandler(action: "play")
        fakePlayCommand.invokeRegisteredHandlers()
        XCTAssertEqual(receivedActions.count, 1)
        XCTAssertEqual(try XCTUnwrap(receivedActions.last)["action"] as? String, "play")
        XCTAssertEqual(plugin.testingNetAddedPlayRemoteTargets(spy: targetSpy), 1)
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 1)
    }

    func testDisableReEnableSinglePlayTargetAndDeliveryOnFakeAdapter() throws {
        registerActionHandler(action: "play")
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 1)

        removeActionHandler(action: "play")
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 0)
        XCTAssertEqual(fakePlayCommand.removedTokens.count, 1)

        registerActionHandler(action: "play")
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 1)
        XCTAssertEqual(fakePlayCommand.addedTokens.count, 2)

        let before = receivedActions.count
        fakePlayCommand.invokeRegisteredHandlers()
        XCTAssertEqual(receivedActions.count, before + 1)
        fakePlayCommand.invokeRegisteredHandlers()
        XCTAssertEqual(receivedActions.count, before + 2)
        _ = try XCTUnwrap(receivedActions.last)["action"] as? String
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
        fakePlayCommand.invokeRegisteredHandlers()
        XCTAssertEqual(receivedActions.count, beforeInvoke + 1)
        XCTAssertEqual(try XCTUnwrap(receivedActions.last)["action"] as? String, "play")
    }

    func testTeardownDoesNotDisableSharedPlayCommandAfterExternalEnable() {
        plugin.testingRemoteCommandForAction = nil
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
        fakePauseCommand.invokeRegisteredHandlers()
        XCTAssertTrue(receivedActions.isEmpty)
    }

    func testBackgroundPluginReleaseRemovesRemoteTargetsOnMain() {
        plugin.testingRemoteCommandForAction = nil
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
        plugin.testingRemoteCommandForAction = nil
        let playCommand = MPRemoteCommandCenter.shared().playCommand
        playCommand.isEnabled = false
        _ = addSharedHostTarget(on: playCommand)
        playCommand.isEnabled = true

        registerActionHandler(action: "play")
        XCTAssertTrue(playCommand.isEnabled)

        removeActionHandler(action: "play")
        XCTAssertTrue(playCommand.isEnabled)
    }

    func testUnregisterDoesNotDisableSharedPlayCommandAfterExternalEnable() {
        plugin.testingRemoteCommandForAction = nil
        let playCommand = MPRemoteCommandCenter.shared().playCommand
        playCommand.isEnabled = false

        registerActionHandler(action: "play")
        XCTAssertTrue(playCommand.isEnabled)

        playCommand.isEnabled = true
        removeActionHandler(action: "play")
        XCTAssertTrue(playCommand.isEnabled)
    }
}