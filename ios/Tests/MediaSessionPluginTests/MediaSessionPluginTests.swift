import XCTest
@testable import MediaSessionPlugin

final class MediaSessionTests: XCTestCase {
    @MainActor
    func testPluginRegistration() {
        let plugin = MediaSessionPlugin()
        XCTAssertEqual(plugin.identifier, "MediaSessionPlugin")
        XCTAssertEqual(plugin.jsName, "MediaSession")
    }
}
