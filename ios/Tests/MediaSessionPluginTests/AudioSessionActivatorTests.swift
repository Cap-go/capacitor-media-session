import AVFoundation
import XCTest
@testable import MediaSessionPlugin

private final class FakeAudioSession: AudioSessionConfiguring {
    var category: AVAudioSession.Category
    var mode: AVAudioSession.Mode
    var categoryOptions: AVAudioSession.CategoryOptions
    var setCategoryCalls = 0
    var activeCalls: [Bool] = []

    init(
        category: AVAudioSession.Category,
        mode: AVAudioSession.Mode = .default,
        options: AVAudioSession.CategoryOptions = []
    ) {
        self.category = category
        self.mode = mode
        self.categoryOptions = options
    }

    func setCategory(
        _ category: AVAudioSession.Category,
        mode: AVAudioSession.Mode,
        options: AVAudioSession.CategoryOptions
    ) throws {
        setCategoryCalls += 1
        self.category = category
        self.mode = mode
        self.categoryOptions = options
    }

    func setActive(_ active: Bool, options: AVAudioSession.SetActiveOptions) throws {
        activeCalls.append(active)
    }
}

final class AudioSessionActivatorTests: XCTestCase {
    func testKeepsHostPlaybackSessionWithMixWithOthers() {
        let session = FakeAudioSession(category: .playback, mode: .spokenAudio, options: [.mixWithOthers])

        AudioSessionActivator.activateForNowPlaying(session)

        XCTAssertEqual(session.setCategoryCalls, 0)
        XCTAssertEqual(session.category, .playback)
        XCTAssertEqual(session.mode, .spokenAudio)
        XCTAssertEqual(session.categoryOptions, [.mixWithOthers])
        XCTAssertEqual(session.activeCalls, [true])
    }

    func testKeepsHostPlayAndRecordSession() {
        let session = FakeAudioSession(category: .playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .mixWithOthers])

        AudioSessionActivator.activateForNowPlaying(session)

        XCTAssertEqual(session.setCategoryCalls, 0)
        XCTAssertEqual(session.category, .playAndRecord)
        XCTAssertEqual(session.mode, .voiceChat)
        XCTAssertEqual(session.categoryOptions, [.defaultToSpeaker, .mixWithOthers])
        XCTAssertEqual(session.activeCalls, [true])
    }

    func testKeepsHostAmbientSession() {
        let session = FakeAudioSession(category: .ambient, mode: .moviePlayback, options: [.mixWithOthers])

        AudioSessionActivator.activateForNowPlaying(session)

        XCTAssertEqual(session.setCategoryCalls, 0)
        XCTAssertEqual(session.category, .ambient)
        XCTAssertEqual(session.mode, .moviePlayback)
        XCTAssertEqual(session.categoryOptions, [.mixWithOthers])
        XCTAssertEqual(session.activeCalls, [true])
    }

    func testUpgradesUntouchedDefaultSessionToPlayback() {
        let session = FakeAudioSession(category: .soloAmbient, mode: .default, options: [])

        AudioSessionActivator.activateForNowPlaying(session)

        XCTAssertEqual(session.setCategoryCalls, 1)
        XCTAssertEqual(session.category, .playback)
        XCTAssertEqual(session.mode, .default)
        XCTAssertEqual(session.categoryOptions, [])
        XCTAssertEqual(session.activeCalls, [true])
    }

    func testUpgradesDefaultSessionWhenOptInIsExplicitlyTrue() {
        let session = FakeAudioSession(category: .soloAmbient, mode: .default, options: [])

        AudioSessionActivator.activateForNowPlaying(session, upgradeDefaultSession: true)

        XCTAssertEqual(session.setCategoryCalls, 1)
        XCTAssertEqual(session.category, .playback)
        XCTAssertEqual(session.mode, .default)
        XCTAssertEqual(session.categoryOptions, [])
        XCTAssertEqual(session.activeCalls, [true])
    }

    func testKeepsDefaultSessionWhenHostOptsOut() {
        let session = FakeAudioSession(category: .soloAmbient, mode: .default, options: [])

        AudioSessionActivator.activateForNowPlaying(session, upgradeDefaultSession: false)

        XCTAssertEqual(session.setCategoryCalls, 0)
        XCTAssertEqual(session.category, .soloAmbient)
        XCTAssertEqual(session.mode, .default)
        XCTAssertEqual(session.categoryOptions, [])
        XCTAssertEqual(session.activeCalls, [true])
    }

    func testKeepsHostAmbientSessionWhenHostOptsOut() {
        let session = FakeAudioSession(category: .ambient, mode: .default, options: [])

        AudioSessionActivator.activateForNowPlaying(session, upgradeDefaultSession: false)

        XCTAssertEqual(session.setCategoryCalls, 0)
        XCTAssertEqual(session.category, .ambient)
        XCTAssertEqual(session.activeCalls, [true])
    }

    func testKeepsHostSoloAmbientSession() {
        let session = FakeAudioSession(category: .soloAmbient, mode: .spokenAudio, options: [.mixWithOthers])

        AudioSessionActivator.activateForNowPlaying(session)

        XCTAssertEqual(session.setCategoryCalls, 0)
        XCTAssertEqual(session.category, .soloAmbient)
        XCTAssertEqual(session.mode, .spokenAudio)
        XCTAssertEqual(session.categoryOptions, [.mixWithOthers])
        XCTAssertEqual(session.activeCalls, [true])
    }

    func testRealSharedSessionKeepsMixWithOthersAfterActivation() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])

        AudioSessionActivator.activateForNowPlaying(session)

        XCTAssertEqual(session.category, .playback)
        XCTAssertTrue(session.categoryOptions.contains(.mixWithOthers))
        try? session.setActive(false, options: [])
    }
}
