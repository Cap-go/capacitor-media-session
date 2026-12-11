import AVFoundation

/// Minimal view of `AVAudioSession` so activation logic can be tested with a fake session.
protocol AudioSessionConfiguring: AnyObject {
    var category: AVAudioSession.Category { get }
    var mode: AVAudioSession.Mode { get }
    var categoryOptions: AVAudioSession.CategoryOptions { get }
    func setCategory(
        _ category: AVAudioSession.Category,
        mode: AVAudioSession.Mode,
        options: AVAudioSession.CategoryOptions
    ) throws
    func setActive(_ active: Bool, options: AVAudioSession.SetActiveOptions) throws
}

extension AVAudioSession: AudioSessionConfiguring {}

enum AudioSessionActivator {
    /// Activates the session for Now Playing. Only the untouched system default
    /// (`.soloAmbient`, `.default`, no options) is upgraded to `.playback`, so audio keeps
    /// playing on lock or with the Silent switch. Any host-configured session is left as is.
    static func activateForNowPlaying(_ session: AudioSessionConfiguring) {
        if session.category == .soloAmbient, session.mode == .default, session.categoryOptions.isEmpty {
            try? session.setCategory(.playback, mode: .default, options: [])
        }
        try? session.setActive(true, options: [])
    }
}