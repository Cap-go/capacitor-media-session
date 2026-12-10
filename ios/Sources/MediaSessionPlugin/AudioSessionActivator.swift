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
    /// iOS starts every app in `.soloAmbient`. Only this untouched default is switched to `.playback`;
    /// any category the host set explicitly (`.ambient`, `.playback`, `.playAndRecord`, ...) is kept.
    static let unconfiguredDefaultCategory: AVAudioSession.Category = .soloAmbient

    /// Options that `.playback` accepts. Other options are dropped only when the default category is replaced.
    static let playbackCompatibleOptions: AVAudioSession.CategoryOptions = [
        .mixWithOthers,
        .duckOthers,
        .interruptSpokenAudioAndMixWithOthers
    ]

    /// Modes that `.playback` accepts. Any other mode falls back to `.default`.
    static let playbackCompatibleModes: Set<AVAudioSession.Mode> = [.default, .moviePlayback, .spokenAudio]

    /// Activates the session for Now Playing without overwriting the host's category, options or mode.
    static func activateForNowPlaying(_ session: AudioSessionConfiguring) {
        if session.category == unconfiguredDefaultCategory {
            let options = session.categoryOptions.intersection(playbackCompatibleOptions)
            let mode = playbackCompatibleModes.contains(session.mode) ? session.mode : .default
            try? session.setCategory(.playback, mode: mode, options: options)
        }
        try? session.setActive(true, options: [])
    }
}
