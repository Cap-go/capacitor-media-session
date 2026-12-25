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
