import Foundation
import MediaPlayer

enum NowPlayingInfoMutator {
    static let metadataKeys: [String] = [
        MPMediaItemPropertyTitle,
        MPMediaItemPropertyArtist,
        MPMediaItemPropertyAlbumTitle,
        MPMediaItemPropertyArtwork
    ]

    /// Replaces title, artist, album and artwork keys while keeping playback/position fields.
    static func replacingMetadata(
        in current: [String: Any],
        title: String?,
        artist: String?,
        album: String?,
        artwork: MPMediaItemArtwork?
    ) -> [String: Any] {
        var next = current
        for key in metadataKeys {
            next.removeValue(forKey: key)
        }
        if let title {
            next[MPMediaItemPropertyTitle] = title
        }
        if let artist {
            next[MPMediaItemPropertyArtist] = artist
        }
        if let album {
            next[MPMediaItemPropertyAlbumTitle] = album
        }
        if let artwork {
            next[MPMediaItemPropertyArtwork] = artwork
        }
        return next
    }

    static func mergingPlaybackFields(
        into current: [String: Any],
        updates: [String: Any]
    ) -> [String: Any] {
        var next = current
        for (key, value) in updates {
            next[key] = value
        }
        return next
    }
}
