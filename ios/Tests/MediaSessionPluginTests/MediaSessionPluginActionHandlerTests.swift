import Capacitor
import MediaPlayer
import XCTest
@testable import MediaSessionPlugin

@MainActor
final class MediaSessionPluginActionHandlerTests: MediaSessionPluginActionHandlerTestCase {
    func testResetSignalsGenerationOnlyWhenListenerRemoved() {
        let bridge = RecordingBridge()
        plugin.bridge = bridge
        let reset = makePluginCall(
            callbackId: "reset",
            methodName: "removeAllListeners",
            options: [:],
            success: { _, _ in },
            error: { _ in XCTFail("reset failed") }
        )
        plugin.removeAllListeners(reset)
        addActionHandlerListener()
        plugin.resetListeners(reset, onMain: false)
        plugin.removeAllListeners(reset)
        XCTAssertEqual(bridge.signals, [
            #"capgoMediaSessionListenersRemoved{"generation":1}"#,
            #"capgoMediaSessionListenersRemoved{"generation":2}"#
        ])
    }

    func testEarlierArtworkCompletionCannotOverwriteLaterMetadata() async {
        var completed: [String] = []
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            // A file URL queues the completion on main behind the second metadata update.
            plugin.setMetadata(makePluginCall(
                callbackId: "old",
                methodName: "setMetadata",
                options: ["title": "Old", "artwork": [["src": "file:///missing-artwork.png"] as JSObject]],
                success: { _, _ in
                    completed.append("old")
                    done.resume()
                },
                error: { _ in
                    XCTFail("old metadata failed")
                    done.resume()
                }
            ))
            plugin.setMetadata(makePluginCall(
                callbackId: "new",
                methodName: "setMetadata",
                options: ["title": "New"],
                success: { _, _ in completed.append("new") },
                error: { _ in XCTFail("new metadata failed") }
            ))
        }
        XCTAssertEqual(completed, ["new", "old"])
        XCTAssertEqual(plugin.nowPlayingInfo[MPMediaItemPropertyTitle] as? String, "New")
    }

    func testSeekToDeliversPositionAsSeekTime() throws {
        // MediaPlayer exposes no public event initializer. Supply only the property read by the handler.
        final class PositionEvent: MPChangePlaybackPositionCommandEvent {
            override var positionTime: TimeInterval { 42.5 }
        }
        let event = try XCTUnwrap(class_createInstance(PositionEvent.self, 0) as? PositionEvent)
        registerActionHandler(action: "seekto")
        let target = try XCTUnwrap(plugin.actionTargetTokens["seekto"])
        XCTAssertEqual(target.handler(event), .success)
        XCTAssertEqual(receivedActions.count, 1)
        XCTAssertEqual(receivedActions.first?["action"] as? String, "seekto")
        XCTAssertEqual(receivedActions.first?["seekTime"] as? Double, 42.5)
    }

    func testAllProductionCommandMappings() {
        let center = MPRemoteCommandCenter.shared()
        let mappings: [(String, MPRemoteCommand)] = [
            ("play", center.playCommand), ("pause", center.pauseCommand),
            ("nexttrack", center.nextTrackCommand), ("previoustrack", center.previousTrackCommand),
            ("seekforward", center.skipForwardCommand), ("seekbackward", center.skipBackwardCommand),
            ("stop", center.stopCommand), ("seekto", center.changePlaybackPositionCommand)
        ]
        plugin.testingRemoteCommandForAction = nil
        for (action, command) in mappings {
            registerActionHandler(action: action)
            XCTAssertTrue(plugin.actionTargetTokens[action]?.command === command, action)
        }
    }

    func testProductionPauseMapping() {
        plugin.testingRemoteCommandForAction = nil
        registerActionHandler(action: "pause")
        XCTAssertTrue(plugin.actionTargetTokens["pause"]?.command === MPRemoteCommandCenter.shared().pauseCommand)
    }

    func testInitialRegistrationDeliversViaSharedPlayCommand() throws {
        registerActionHandler(action: "play")
        XCTAssertEqual(receivedActions.count, 0)
        fakePlayCommand.invokeRegisteredHandlers()
        XCTAssertEqual(receivedActions.count, 1)
        XCTAssertEqual(try XCTUnwrap(receivedActions.last)["action"] as? String, "play")
    }

    func testPlayAndPauseRemoteCommandsReachActionHandlerListener() throws {
        registerActionHandler(action: "play")
        registerActionHandler(action: "pause")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("pause"))

        fakePlayCommand.invokeRegisteredHandlers()
        fakePauseCommand.invokeRegisteredHandlers()

        XCTAssertEqual(receivedActions.count, 2)
        XCTAssertEqual(try XCTUnwrap(receivedActions.first)["action"] as? String, "play")
        XCTAssertEqual(try XCTUnwrap(receivedActions.dropFirst().first)["action"] as? String, "pause")
    }

    func testReplacedHandlerIsTheOnlyOneThatFires() throws {
        registerActionHandler(action: "play")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
        let afterFirstRegistration = receivedActions.count
        XCTAssertEqual(targetSpy.addedTargets.count, 1)

        registerActionHandler(action: "play")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.addedTargets.count, 1)
        XCTAssertEqual(targetSpy.removedTargets.count, 0)
        XCTAssertEqual(plugin.testingNetAddedPlayRemoteTargets(spy: targetSpy), 1)

        fakePlayCommand.invokeRegisteredHandlers()

        XCTAssertEqual(afterFirstRegistration, 0)
        XCTAssertEqual(receivedActions.count, 1)
        XCTAssertEqual(try XCTUnwrap(receivedActions.last)["action"] as? String, "play")
    }

    func testUnregisterRestoresDisabledPlayAfterReplacement() {
        fakePlayCommand.isEnabled = false
        registerActionHandler(action: "play")
        registerActionHandler(action: "play")
        XCTAssertTrue(fakePlayCommand.isEnabled)
        removeActionHandler(action: "play")
        XCTAssertFalse(fakePlayCommand.isEnabled)
    }

    func testSharedPlayCommandRestoredOnlyAfterLastPluginReleasesIt() {
        plugin.testingRemoteCommandForAction = nil
        let play = MPRemoteCommandCenter.shared().playCommand
        let original = play.isEnabled
        defer { play.isEnabled = original }
        play.isEnabled = false
        registerActionHandler(action: "play")
        var second: MediaSessionPlugin? = MediaSessionPlugin()
        second?.configureActionHandler(action: "play", enabled: true, command: play)
        XCTAssertTrue(second?.testingHasRegisteredRemoteTarget("play") == true)
        removeActionHandler(action: "play")
        XCTAssertTrue(play.isEnabled)
        second = nil
        XCTAssertFalse(play.isEnabled)
    }

    func testTeardownRestoresDisabledPlay() {
        fakePlayCommand.isEnabled = false
        registerActionHandler(action: "play")
        XCTAssertTrue(fakePlayCommand.isEnabled)
        plugin.testingTearDownAllRemoteCommandTargets()
        XCTAssertFalse(fakePlayCommand.isEnabled)
    }

    func testTeardownLeavesPreEnabledHostCommandAndTargetAlone() {
        fakePlayCommand.isEnabled = true
        var hostCalls = 0
        _ = addSharedHostTarget(on: fakePlayCommand) { _ in
            hostCalls += 1
            return .success
        }
        let writes = fakePlayCommand.enabledWrites
        registerActionHandler(action: "play")
        plugin.testingTearDownAllRemoteCommandTargets()
        XCTAssertEqual(fakePlayCommand.enabledWrites, writes)
        XCTAssertTrue(fakePlayCommand.isEnabled)
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 1)
        fakePlayCommand.invokeRegisteredHandlers()
        XCTAssertEqual(hostCalls, 1)
        XCTAssertTrue(receivedActions.isEmpty)
    }

    func testLastReleaseLeavesHostDisabledPreEnabledCommandUntouched() {
        let play = MPRemoteCommandCenter.shared().playCommand
        let original = play.isEnabled
        defer { play.isEnabled = original }
        play.isEnabled = true
        let writes = fakePlayCommand.enabledWrites
        registerActionHandler(action: "play")
        play.isEnabled = false

        let second = MediaSessionPlugin()
        second.configureActionHandler(action: "play", enabled: true, command: fakePlayCommand)
        XCTAssertFalse(play.isEnabled)
        removeActionHandler(action: "play")
        second.tearDownAllRemoteCommandTargets()

        XCTAssertFalse(play.isEnabled)
        XCTAssertEqual(fakePlayCommand.enabledWrites, writes)
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 0)
    }

    func testSeekToReplacementPreservesOriginalDisabledState() {
        let command = MPRemoteCommandCenter.shared().changePlaybackPositionCommand
        command.isEnabled = false
        registerActionHandler(action: "seekto")
        registerActionHandler(action: "seekto")
        XCTAssertTrue(command.isEnabled)
        removeActionHandler(action: "seekto")
        XCTAssertFalse(command.isEnabled)
    }

    func testDisableWithoutRegistrationDoesNotDisablePlayCommand() {
        plugin.testingRemoteCommandForAction = nil
        let commandCenter = MPRemoteCommandCenter.shared()
        commandCenter.playCommand.isEnabled = true

        removeActionHandler(action: "play")

        XCTAssertTrue(commandCenter.playCommand.isEnabled)
        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))
    }

    func testRemovedHandlerDoesNotFire() {
        registerActionHandler(action: "play")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.addedTargets.count, 1)
        removeActionHandler(action: "play")
        XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))
        XCTAssertEqual(targetSpy.removedTargets.count, 1)
        XCTAssertEqual(targetSpy.removedTargets.last?.action, "play")
        XCTAssertEqual(fakePlayCommand.removedTokens.count, 1)

        _ = plugin.actionTargetTokens["play"]?.handler(nil)
        XCTAssertTrue(receivedActions.isEmpty)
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

    func testUnregisterRemovesPluginFakeTargetToken() {
        registerActionHandler(action: "play")
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 1)
        removeActionHandler(action: "play")
        XCTAssertEqual(fakePlayCommand.removedTokens.count, 1)
        XCTAssertEqual(fakePlayCommand.liveHandlerCount, 0)
    }
}
