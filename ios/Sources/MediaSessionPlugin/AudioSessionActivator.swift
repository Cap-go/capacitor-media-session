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
    /// Activates the session for Now Playing without overwriting the host's category, mode or options.
    static func activateForNowPlaying(_ session: AudioSessionConfiguring) {
        try? session.setActive(true, options: [])
    }
}