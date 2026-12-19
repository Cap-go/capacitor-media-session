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
    /// Activates the session for Now Playing. When `upgradeDefaultSession` is true, a session
    /// that is exactly `.soloAmbient` / `.default` / no options is set to `.playback` first, so
    /// audio keeps playing on lock or with the Silent switch. iOS cannot tell that tuple apart
    /// from a host that chose it on purpose, so hosts opt out with
    /// `plugins.MediaSession.iosAutoConfigureAudioSession = false`. Any other host-configured
    /// session is always left as is.
    static func activateForNowPlaying(_ session: AudioSessionConfiguring, upgradeDefaultSession: Bool = true) {
        if upgradeDefaultSession,
           session.category == .soloAmbient,
           session.mode == .default,
           session.categoryOptions.isEmpty {
            try? session.setCategory(.playback, mode: .default, options: [])
        }
        try? session.setActive(true, options: [])
    }
}
