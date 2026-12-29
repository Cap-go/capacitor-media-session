import Capacitor
import MediaPlayer
import UIKit
import XCTest
@testable import MediaSessionPlugin

private final class FakeRemoteCommand: RemoteCommandControlling {
    var isEnabled = false
    private var nextToken = 0
    private var targets: [Int: (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus] = [:]

    var targetCount: Int {
        targets.count
    }

    func addTarget(handler: @escaping (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus) -> Any {
        nextToken += 1
        let token = nextToken
        targets[token] = handler
        return token
    }

    func removeTarget(_ target: Any?) {
        if let token = target as? Int {
            targets.removeValue(forKey: token)
        }
    }

    func fire(_ event: MPRemoteCommandEvent) {
        for handler in Array(targets.values) {
            _ = handler(event)
        }
    }
}

final class MediaSessionTests: XCTestCase {
    @MainActor
    func testPluginRegistrationUsesCallbackForSetActionHandler() {
        let plugin = MediaSessionPlugin()
        XCTAssertEqual(plugin.identifier, "MediaSessionPlugin")
        XCTAssertEqual(plugin.jsName, "MediaSession")
        let method = plugin.pluginMethods.first { $0.name == "setActionHandler" }
        XCTAssertEqual(method?.returnType, CAPPluginReturnCallback)
    }

    @MainActor
    func testActionHandlerReplacesAndRemovesTargets() throws {
        let plugin = MediaSessionPlugin()
        let command = FakeRemoteCommand()

        var firstCalls: [[String: Any]] = []
        let firstCall = try XCTUnwrap(CAPPluginCall(
            callbackId: "1",
            methodName: "setActionHandler",
            options: ["action": "pause"],
            success: { result, _ in
                if let data = result?.data {
                    firstCalls.append(data)
                }
            },
            error: { _ in }
        ))

        plugin.applyActionHandler(action: "pause", call: firstCall, command: command)
        XCTAssertTrue(command.isEnabled)
        XCTAssertTrue(firstCall.keepAlive)
        XCTAssertEqual(command.targetCount, 1)

        command.fire(MPRemoteCommandEvent())
        XCTAssertEqual(firstCalls.count, 1)
        XCTAssertEqual(firstCalls.first?["action"] as? String, "pause")

        var secondCalls: [[String: Any]] = []
        let secondCall = try XCTUnwrap(CAPPluginCall(
            callbackId: "2",
            methodName: "setActionHandler",
            options: ["action": "pause"],
            success: { result, _ in
                if let data = result?.data {
                    secondCalls.append(data)
                }
            },
            error: { _ in }
        ))

        plugin.applyActionHandler(action: "pause", call: secondCall, command: command)
        XCTAssertFalse(firstCall.keepAlive)
        XCTAssertTrue(secondCall.keepAlive)
        XCTAssertEqual(command.targetCount, 1)

        command.fire(MPRemoteCommandEvent())
        XCTAssertEqual(firstCalls.count, 1)
        XCTAssertEqual(secondCalls.count, 1)
        XCTAssertEqual(secondCalls.first?["action"] as? String, "pause")

        plugin.applyActionHandler(action: "pause", call: nil, command: command)
        XCTAssertFalse(secondCall.keepAlive)
        XCTAssertFalse(command.isEnabled)
        XCTAssertEqual(command.targetCount, 0)
    }

    @MainActor
    func testDispatchActionIncludesSeekTimeForSeekTo() throws {
        let plugin = MediaSessionPlugin()
        let command = FakeRemoteCommand()

        var received: [[String: Any]] = []
        let call = try XCTUnwrap(CAPPluginCall(
            callbackId: "3",
            methodName: "setActionHandler",
            options: ["action": "seekto"],
            success: { result, _ in
                if let data = result?.data {
                    received.append(data)
                }
            },
            error: { _ in }
        ))

        plugin.applyActionHandler(action: "seekto", call: call, command: command)
        plugin.dispatchAction(action: "seekto", seekTime: 42.5)

        XCTAssertEqual(received.count, 1)
        XCTAssertEqual(received.first?["action"] as? String, "seekto")
        XCTAssertEqual(received.first?["seekTime"] as? Double, 42.5)
    }

    @MainActor
    func testSetMetadataReplacesFieldsPreservesPlaybackKeysAndIgnoresStaleArtwork() {
        let plugin = MediaSessionPlugin()
        plugin.nowPlayingInfo[MPNowPlayingInfoPropertyPlaybackRate] = 1.0
        plugin.nowPlayingInfo[MPMediaItemPropertyPlaybackDuration] = 120.0
        plugin.nowPlayingInfo[MPNowPlayingInfoPropertyElapsedPlaybackTime] = 30.0

        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 2, height: 2))
        let image = renderer.image { context in
            UIColor.red.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 2, height: 2))
        }
        let artwork = MPMediaItemArtwork(boundsSize: image.size) { _ in image }

        let firstRequest = plugin.beginMetadataUpdate(
            title: "Episode 1",
            artist: "Podcast",
            album: "Season 1",
            artwork: artwork
        )
        XCTAssertEqual(plugin.nowPlayingInfo[MPMediaItemPropertyTitle] as? String, "Episode 1")
        XCTAssertEqual(plugin.nowPlayingInfo[MPMediaItemPropertyArtist] as? String, "Podcast")
        XCTAssertEqual(plugin.nowPlayingInfo[MPMediaItemPropertyAlbumTitle] as? String, "Season 1")
        XCTAssertNotNil(plugin.nowPlayingInfo[MPMediaItemPropertyArtwork])

        let secondRequest = plugin.beginMetadataUpdate(title: "Episode 2", artist: nil, album: nil)
        XCTAssertEqual(plugin.nowPlayingInfo[MPMediaItemPropertyTitle] as? String, "Episode 2")
        XCTAssertNil(plugin.nowPlayingInfo[MPMediaItemPropertyArtist])
        XCTAssertNil(plugin.nowPlayingInfo[MPMediaItemPropertyAlbumTitle])
        XCTAssertNil(plugin.nowPlayingInfo[MPMediaItemPropertyArtwork])
        XCTAssertEqual(plugin.nowPlayingInfo[MPNowPlayingInfoPropertyPlaybackRate] as? Double, 1.0)
        XCTAssertEqual(plugin.nowPlayingInfo[MPMediaItemPropertyPlaybackDuration] as? Double, 120.0)
        XCTAssertEqual(plugin.nowPlayingInfo[MPNowPlayingInfoPropertyElapsedPlaybackTime] as? Double, 30.0)

        XCTAssertFalse(plugin.applyLoadedArtwork(artwork, for: firstRequest))
        XCTAssertNil(plugin.nowPlayingInfo[MPMediaItemPropertyArtwork])
        XCTAssertTrue(plugin.applyLoadedArtwork(artwork, for: secondRequest))
        XCTAssertNotNil(plugin.nowPlayingInfo[MPMediaItemPropertyArtwork])

        _ = plugin.beginMetadataUpdate(title: nil, artist: nil, album: nil)
        XCTAssertNil(plugin.nowPlayingInfo[MPMediaItemPropertyTitle])
        XCTAssertNil(plugin.nowPlayingInfo[MPMediaItemPropertyArtist])
        XCTAssertNil(plugin.nowPlayingInfo[MPMediaItemPropertyAlbumTitle])
        XCTAssertNil(plugin.nowPlayingInfo[MPMediaItemPropertyArtwork])
        XCTAssertEqual(plugin.nowPlayingInfo[MPNowPlayingInfoPropertyPlaybackRate] as? Double, 1.0)
    }
}
