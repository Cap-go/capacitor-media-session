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
    /// Categories that already allow background playback; the host's configuration is kept as is.
    static let playbackCapableCategories: Set<AVAudioSession.Category> = [.playback, .playAndRecord]

    /// Options that `.playback` accepts. Other host options are dropped only when the category must change.
    static let playbackCompatibleOptions: AVAudioSession.CategoryOptions = [
        .mixWithOthers,
        .duckOthers,
        .interruptSpokenAudioAndMixWithOthers
    ]

    /// Modes that `.playback` accepts. Any other mode falls back to `.default`.
    static let playbackCompatibleModes: Set<AVAudioSession.Mode> = [.default, .moviePlayback, .spokenAudio]

    /// Activates the session for Now Playing without overwriting the host's category options or mode.
    static func activateForNowPlaying(_ session: AudioSessionConfiguring) {
        if !playbackCapableCategories.contains(session.category) {
            let options = session.categoryOptions.intersection(playbackCompatibleOptions)
            let mode = playbackCompatibleModes.contains(session.mode) ? session.mode : .default
            try? session.setCategory(.playback, mode: mode, options: options)
        }
        try? session.setActive(true, options: [])
    }
}
