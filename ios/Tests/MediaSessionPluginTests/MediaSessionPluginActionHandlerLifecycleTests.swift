import MediaPlayer
import XCTest
@testable import MediaSessionPlugin

@MainActor
final class MediaSessionActionHandlerLifecycleTests: MediaSessionPluginActionHandlerTestCase {
    func testTeardownRemovesRemoteCommandTargets() {
        registerActionHandler(action: "play")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.addedTargets.count, 1)

        plugin.testingTearDownAllRemoteCommandTargets()

        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.removedTargets.count, 1)
        XCTAssertEqual(fakePlayCommand.removedTokens.count, 1)
        _ = plugin.actionTargetTokens["play"]?.handler(nil)
        XCTAssertTrue(receivedActions.isEmpty)
    }

    func testTeardownPreventsPlayCommandDeliveryThroughFakeAdapter() {
        registerActionHandler(action: "play")
        let baseline = receivedActions.count
        fakePlayCommand.invokeRegisteredHandlers()
        XCTAssertEqual(receivedActions.count, baseline + 1)

        plugin.testingTearDownAllRemoteCommandTargets()
        let afterTeardown = receivedActions.count
        _ = plugin.actionTargetTokens["play"]?.handler(nil)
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

    func testTeardownRestoresDisabledPlayCommandAfterExternalEnable() {
        plugin.testingRemoteCommandForAction = nil
        let commandCenter = MPRemoteCommandCenter.shared()
        commandCenter.playCommand.isEnabled = false

        registerActionHandler(action: "play")
        XCTAssertTrue(commandCenter.playCommand.isEnabled)

        commandCenter.playCommand.isEnabled = true
        plugin.testingTearDownAllRemoteCommandTargets()

        XCTAssertFalse(commandCenter.playCommand.isEnabled)
    }

    func testQueuedRegistrationIsDroppedAfterTeardownBeforeMainBlockRuns() {
        assertQueuedRegistrationDroppedAfterTeardown(tearDownBeforeMainApply: false)
    }

    func testQueuedRegistrationIsDroppedWhenTeardownRunsOnMainBeforeApply() {
        assertQueuedRegistrationDroppedAfterTeardown(tearDownBeforeMainApply: true)
    }

    private func assertQueuedRegistrationDroppedAfterTeardown(tearDownBeforeMainApply: Bool) {
        let enqueuedOnBridge = expectation(description: "setActionHandler enqueued before main apply")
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
            success: { result, _ in
                let payload = result?.data as? [String: Any]
                XCTAssertEqual(payload?["generation"] as? UInt64, 0)
                XCTAssertEqual(payload?["resetGeneration"] as? UInt64, 1)
                settled.fulfill()
            },
            error: { _ in
                XCTFail("setActionHandler failed")
                settled.fulfill()
            }
        )
        if tearDownBeforeMainApply {
            DispatchQueue.global(qos: .userInitiated).async { [plugin] in
                plugin.setActionHandler(call)
            }
        } else {
            // Stay on main until both enqueue and teardown have completed.
            plugin.setActionHandler(call)
        }
        wait(for: [enqueuedOnBridge], timeout: 1)
        drainMainQueue()
        wait(for: [settled], timeout: 1)
        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.addedTargets.filter { $0.action == "play" }.count, 0)
    }

    func testBridgeResetRemoveAllListenersTearsDownRemoteTargets() {
        fakePauseCommand.isEnabled = false
        registerActionHandler(action: "pause")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("pause"))
        let call = makePluginCall(
            callbackId: "remove-all-listeners",
            methodName: "removeAllListeners",
            options: [:],
            success: { _, _ in },
            error: { _ in XCTFail("removeAllListeners failed") }
        )

        plugin.removeAllListeners(call)

        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("pause"))
        XCTAssertFalse(fakePauseCommand.isEnabled)
        XCTAssertEqual(fakePauseCommand.liveHandlerCount, 0)
        XCTAssertEqual(fakePauseCommand.removedTokens.count, 1)
        _ = plugin.actionTargetTokens["pause"]?.handler(nil)
        XCTAssertTrue(receivedActions.isEmpty)
    }

    func testListenerAddedBeforeQueuedBridgeTeardownReceivesPlay() throws {
        let reset = makePluginCall(
            callbackId: "reset-before-listener",
            methodName: "removeAllListeners",
            options: [:],
            success: { _, _ in },
            error: { _ in XCTFail("removeAllListeners failed") }
        )
        // Run the bridge path in one main turn so queued teardown cannot overtake addListener.
        plugin.resetListeners(reset, onMain: false)
        addActionHandlerListener()
        registerActionHandler(action: "play")
        fakePlayCommand.invokeRegisteredHandlers()
        XCTAssertEqual(receivedActions.count, 1)
        XCTAssertEqual(try XCTUnwrap(receivedActions.first)["action"] as? String, "play")
    }

    func testRegistrationImmediatelyAfterBackgroundResetInstallsTarget() {
        let reset = makePluginCall(
            callbackId: "reset-before-play",
            methodName: "removeAllListeners",
            options: [:],
            success: { _, _ in },
            error: { _ in XCTFail("removeAllListeners failed") }
        )
        registerActionHandler(action: "play", afterBackgroundReset: reset)
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 1)
        fakePlayCommand.invokeRegisteredHandlers()
        XCTAssertEqual(receivedActions.count, 1)
    }

    func testProductionRemoverDetachesOnlyItsToken() throws {
        let host = fakePlayCommand.registerTarget { _ in .success }
        plugin.configureActionHandler(action: "play", enabled: true, command: fakePlayCommand)
        let token = try XCTUnwrap(fakePlayCommand.addedTokens.last)
        plugin.configureActionHandler(action: "play", enabled: false, command: fakePlayCommand)
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 1)
        XCTAssertEqual(fakePlayCommand.removedTokens.count, 1)
        XCTAssertTrue(fakePlayCommand.removedTokens.first as AnyObject? === token as AnyObject)
        fakePlayCommand.removeTarget(host)
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 0)
    }

    func testBackgroundPluginReleaseRemovesRemoteTargetsOnMain() {
        fakePlayCommand.isEnabled = false
        var backgroundPlugin: MediaSessionPlugin? = MediaSessionPlugin()
        backgroundPlugin?.testingRemoteCommandForAction = { [fakePlayCommand] _ in fakePlayCommand }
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

        XCTAssertEqual(fakePlayCommand.removedTokens.count, 1)
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 0)
        XCTAssertFalse(fakePlayCommand.isEnabled)
    }

    func testUnregisterDoesNotDisableSharedPlayCommand() {
        let playCommand = MPRemoteCommandCenter.shared().playCommand
        playCommand.isEnabled = false
        var hostCalls = 0
        _ = addSharedHostTarget(on: fakePlayCommand) { _ in
            hostCalls += 1
            return .success
        }
        playCommand.isEnabled = true
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 1)

        registerActionHandler(action: "play")
        XCTAssertTrue(playCommand.isEnabled)
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 2)

        removeActionHandler(action: "play")
        XCTAssertTrue(playCommand.isEnabled)
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 1)
        fakePlayCommand.invokeRegisteredHandlers()
        XCTAssertEqual(hostCalls, 1)
        XCTAssertTrue(receivedActions.isEmpty)
    }

    func testUnregisterRestoresDisabledPlayCommandAfterExternalEnable() {
        plugin.testingRemoteCommandForAction = nil
        let playCommand = MPRemoteCommandCenter.shared().playCommand
        playCommand.isEnabled = false

        registerActionHandler(action: "play")
        XCTAssertTrue(playCommand.isEnabled)

        playCommand.isEnabled = true
        removeActionHandler(action: "play")
        XCTAssertFalse(playCommand.isEnabled)
    }
}

@MainActor
final class MediaSessionNavigationTests: MediaSessionPluginActionHandlerTestCase {
    func testListenerInstalledDuringNavigationResetSurvivesOrReportsStale() throws {
        let bridge = RecordingBridge()
        plugin.bridge = bridge
        let listener = makeActionHandlerListener()
        bridge.onSignal = { [plugin] in
            DispatchQueue.global().sync { plugin.addListener(listener) }
        }
        plugin.perform(NSSelectorFromString("removeAllListeners:"), with: nil)
        var installed: UInt64?
        plugin.setActionHandler(makePluginCall(
            callbackId: "new-view", methodName: "setActionHandler",
            options: ["action": "play", "expectedGeneration": 1],
            success: { result, _ in
                let payload = result?.data as? [String: Any]
                installed = payload?["generation"] as? UInt64
                XCTAssertEqual(payload?["resetGeneration"] as? UInt64, 1)
            },
            error: { _ in XCTFail("Registration failed") }
        ))
        drainMainQueue()
        XCTAssertEqual(bridge.signals.count, 1)
        if try XCTUnwrap(installed) == 1 {
            XCTAssertTrue(plugin.hasListeners("actionHandler"))
            fakePlayCommand.invokeRegisteredHandlers()
            XCTAssertEqual(receivedActions.count, 1)
        } else {
            XCTAssertEqual(installed, 0)
            XCTAssertFalse(plugin.hasListeners("actionHandler"))
        }
    }

    func testUnstampedOldCallCannotAdoptNewListenerGeneration() {
        assertUnstampedCallRejected(listenerFirst: true)
    }

    func testUnstampedRegistrationBeforeDirectListenerRejectsAfterReset() {
        assertUnstampedCallRejected(listenerFirst: false)
    }

    func testOlderJavaScriptRegistersAfterNavigationWithoutCapacitorBridge() {
        plugin.perform(NSSelectorFromString("removeAllListeners:"), with: nil)
        drainMainQueue()
        addActionHandlerListener()
        registerLegacyActionHandler(action: "play")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
    }

    private func assertUnstampedCallRejected(listenerFirst: Bool) {
        var rejected = false
        let pending = makePluginCall(
            callbackId: "unstamped", methodName: "setActionHandler", options: ["action": "pause"],
            success: { _, _ in XCTFail("Unstamped registration resolved after reset") },
            error: { _ in rejected = true }
        )
        plugin.perform(NSSelectorFromString("removeAllListeners:"), with: nil)
        if listenerFirst { addActionHandlerListener() }
        plugin.setActionHandler(pending)
        if !listenerFirst { addActionHandlerListener() }
        drainMainQueue()
        XCTAssertTrue(rejected)
        XCTAssertTrue(fakePauseCommand.addedTokens.isEmpty)
        registerActionHandler(action: "pause")
        fakePauseCommand.invokeRegisteredHandlers()
        XCTAssertEqual(receivedActions.count, 1)
    }

    func testPublicRemovalReleasesSavedDirectListener() {
        let bridge = RecordingBridge()
        plugin.bridge = bridge
        let listener = makeActionHandlerListener()
        plugin.addListener(listener)
        bridge.saveCall(listener)
        XCTAssertTrue(listener.keepAlive)
        XCTAssertTrue(bridge.savedCall(withID: listener.callbackId) === listener)
        plugin.removeAllListeners(makePluginCall(
            callbackId: "bulk", methodName: "removeAllListeners", options: [:],
            success: { _, _ in }, error: { _ in XCTFail("Removal failed") }
        ))
        XCTAssertNil(bridge.savedCall(withID: listener.callbackId))
        XCTAssertFalse(listener.keepAlive)
        XCTAssertFalse(plugin.hasListeners("actionHandler"))
    }

    func testQueuedBeforeNavigationCannotInstallPause() {
        var responses = 0
        let pending = makePluginCall(
            callbackId: "old-view", methodName: "setActionHandler",
            options: ["action": "pause", "expectedGeneration": 0],
            success: { result, _ in
                responses += 1
                let payload = result?.data as? [String: Any]
                XCTAssertEqual(payload?["generation"] as? UInt64, 0)
                XCTAssertEqual(payload?["resetGeneration"] as? UInt64, 1)
            },
            error: { _ in XCTFail("Expected stale generation response") }
        )
        plugin.perform(NSSelectorFromString("removeAllListeners:"), with: nil)
        plugin.setActionHandler(pending)
        drainMainQueue()
        XCTAssertTrue(fakePauseCommand.addedTokens.isEmpty)
        addActionHandlerListener()
        plugin.setActionHandler(pending)
        drainMainQueue()
        XCTAssertTrue(fakePauseCommand.addedTokens.isEmpty)
        XCTAssertEqual(responses, 2)
    }

    func testRetiredPlayClosureCannotDeliverAfterReEnable() throws {
        registerActionHandler(action: "play")
        let retired = try XCTUnwrap(plugin.actionTargetTokens["play"]?.handler)
        removeActionHandler(action: "play")
        registerActionHandler(action: "play")
        XCTAssertEqual(retired(nil), .commandFailed)
        fakePlayCommand.invokeRegisteredHandlers()
        XCTAssertEqual(receivedActions.count, 1)
    }
}
