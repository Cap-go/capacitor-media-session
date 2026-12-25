import Capacitor
import MediaPlayer
import UIKit
import XCTest
@testable import MediaSessionPlugin

final class NowPlayingInfoMutatorTests: XCTestCase {
    func testReplacingMetadataClearsMissingFields() {
        let artwork = MPMediaItemArtwork(boundsSize: CGSize(width: 1, height: 1)) { _ in UIImage() }
        var state: [String: Any] = [
            MPMediaItemPropertyTitle: "Episode 1",
            MPMediaItemPropertyArtist: "Podcast",
            MPMediaItemPropertyAlbumTitle: "Season 1",
            MPMediaItemPropertyArtwork: artwork,
            MPNowPlayingInfoPropertyPlaybackRate: 1.0,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: 12.0
        ]

        state = NowPlayingInfoMutator.replacingMetadata(
            in: state,
            title: nil,
            artist: nil,
            album: nil,
            artwork: nil
        )

        XCTAssertNil(state[MPMediaItemPropertyTitle])
        XCTAssertNil(state[MPMediaItemPropertyArtist])
        XCTAssertNil(state[MPMediaItemPropertyAlbumTitle])
        XCTAssertNil(state[MPMediaItemPropertyArtwork])
        XCTAssertEqual(state[MPNowPlayingInfoPropertyPlaybackRate] as? Double, 1.0)
        XCTAssertEqual(state[MPNowPlayingInfoPropertyElapsedPlaybackTime] as? Double, 12.0)
    }

    func testReplacingMetadataSetsProvidedFieldsOnly() {
        let state: [String: Any] = [
            MPMediaItemPropertyTitle: "Old",
            MPMediaItemPropertyArtist: "Old Artist"
        ]

        let updated = NowPlayingInfoMutator.replacingMetadata(
            in: state,
            title: "New",
            artist: nil,
            album: nil,
            artwork: nil
        )

        XCTAssertEqual(updated[MPMediaItemPropertyTitle] as? String, "New")
        XCTAssertNil(updated[MPMediaItemPropertyArtist])
    }

    func testMergingPlaybackFieldsPreservesMetadata() {
        let state: [String: Any] = [
            MPMediaItemPropertyTitle: "Song"
        ]

        let updated = NowPlayingInfoMutator.mergingPlaybackFields(
            into: state,
            updates: [MPNowPlayingInfoPropertyPlaybackRate: 0.0]
        )

        XCTAssertEqual(updated[MPMediaItemPropertyTitle] as? String, "Song")
        XCTAssertEqual(updated[MPNowPlayingInfoPropertyPlaybackRate] as? Double, 0.0)
    }
}

final class MediaSessionTests: XCTestCase {
    @MainActor
    func testPluginRegistration() {
        let plugin = MediaSessionPlugin()
        XCTAssertEqual(plugin.identifier, "MediaSessionPlugin")
        XCTAssertEqual(plugin.jsName, "MediaSession")
    }
}

@MainActor
final class MediaSessionPublicationTests: MediaSessionPluginActionHandlerTestCase {
    func testMetadataIsPublishedAndThenCleared() {
        let center = MPNowPlayingInfoCenter.default()
        let original = center.nowPlayingInfo
        defer { center.nowPlayingInfo = original }
        center.nowPlayingInfo = nil

        call("setMetadata", ["title": "Episode 1", "artist": "Podcast", "album": "Season 1"])
        call("setPlaybackState", ["playbackState": "playing"])
        XCTAssertEqual(center.nowPlayingInfo?[MPMediaItemPropertyTitle] as? String, "Episode 1")
        XCTAssertEqual(center.nowPlayingInfo?[MPMediaItemPropertyArtist] as? String, "Podcast")
        XCTAssertEqual(center.nowPlayingInfo?[MPMediaItemPropertyAlbumTitle] as? String, "Season 1")

        call("setMetadata", [:])
        XCTAssertNil(center.nowPlayingInfo?[MPMediaItemPropertyTitle])
        XCTAssertNil(center.nowPlayingInfo?[MPMediaItemPropertyArtist])
        XCTAssertNil(center.nowPlayingInfo?[MPMediaItemPropertyAlbumTitle])
        XCTAssertEqual(center.nowPlayingInfo?[MPNowPlayingInfoPropertyPlaybackRate] as? Double, 1.0)
    }

    func testMetadataWithArtworkIsPublished() throws {
        let center = MPNowPlayingInfoCenter.default()
        let original = center.nowPlayingInfo
        defer { center.nowPlayingInfo = original }
        center.nowPlayingInfo = nil

        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".png")
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let size = CGSize(width: 2, height: 3)
        try UIGraphicsImageRenderer(size: size, format: format).pngData { $0.fill(CGRect(origin: .zero, size: size)) }
            .write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }

        let settled = expectation(description: "metadata with artwork")
        plugin.setMetadata(makePluginCall(
            callbackId: "artwork", methodName: "setMetadata",
            options: ["title": "Episode 1", "artwork": [["src": file.absoluteString] as JSObject]],
            success: { _, _ in settled.fulfill() },
            error: { _ in XCTFail("setMetadata failed") }
        ))
        wait(for: [settled], timeout: 1)
        XCTAssertEqual(center.nowPlayingInfo?[MPMediaItemPropertyTitle] as? String, "Episode 1")
        let artwork = center.nowPlayingInfo?[MPMediaItemPropertyArtwork] as? MPMediaItemArtwork
        XCTAssertEqual(artwork?.bounds.size, size)
    }

    private func call(_ method: String, _ options: [String: Any]) {
        var resolved = false
        let call = makePluginCall(
            callbackId: method, methodName: method, options: options,
            success: { _, _ in resolved = true }, error: { _ in XCTFail("\(method) failed") }
        )
        plugin.perform(NSSelectorFromString(method + ":"), with: call)
        drainMainQueue()
        XCTAssertTrue(resolved)
    }
}
