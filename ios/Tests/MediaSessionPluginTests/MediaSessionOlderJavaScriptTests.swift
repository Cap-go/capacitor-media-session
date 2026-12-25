import Capacitor
import WebKit
import XCTest
@testable import MediaSessionPlugin

/// JS released before generations existed sends only the action. These tests use Capacitor's own
/// navigation hook and bridge queue, in the order Capacitor uses them.
@MainActor
final class MediaSessionOlderJavaScriptTests: MediaSessionPluginActionHandlerTestCase {
    private final class BridgeDelegate: CAPBridgeDelegate {
        var bridgedWebView: WKWebView?
        var bridgedViewController: UIViewController?
    }

    private let delegate = BridgeDelegate()

    private func makeBridge() -> CapacitorBridge {
        let descriptor = InstanceDescriptor(at: FileManager.default.temporaryDirectory, configuration: nil)
        let bridge = CapacitorBridge(
            with: InstanceConfiguration(with: descriptor, isDebug: false),
            delegate: delegate,
            assetHandler: WebViewAssetHandler(router: CapacitorRouter()),
            delegationHandler: WebViewDelegationHandler(),
            autoRegisterPlugins: false
        )
        bridge.registerPluginInstance(plugin)
        return bridge
    }

    /// Capacitor's hook ignores its web view. Creating one starts WebKit processes, which can stall
    /// the main run loop for seconds, and XCTest creates every test case before the first test runs.
    private func navigate(_ bridge: CapacitorBridge) {
        let hook = #selector(WKNavigationDelegate.webView(_:didStartProvisionalNavigation:))
        XCTAssertTrue(bridge.webViewDelegationHandler.responds(to: hook))
        bridge.webViewDelegationHandler.perform(hook, with: nil, with: nil)
    }

    private func olderCall(_ action: String, settled: @escaping (Bool) -> Void) -> CAPPluginCall {
        makePluginCall(
            callbackId: UUID().uuidString, methodName: "setActionHandler", options: ["action": action],
            success: { _, _ in settled(true) }, error: { _ in settled(false) }
        )
    }

    private func drain(_ bridge: CapacitorBridge) {
        bridge.dispatchQueue.sync {}
        drainMainQueue()
    }

    func testRegistersOnFirstLoadAndAfterRollback() {
        let bridge = makeBridge()
        // The first load, a reload, then two navigations before the bridge queue catches up.
        for resets in [1, 1, 2] {
            for _ in 0..<resets { navigate(bridge) }
            XCTAssertFalse(plugin.testingHasRegisteredRemoteTarget("play"))
            var accepted: Bool?
            let register = olderCall("play") { accepted = $0 }
            // Older binaries accepted a listener added after the registration.
            let listener = makeActionHandlerListener()
            bridge.dispatchQueue.async { [plugin] in
                plugin.setActionHandler(register)
                plugin.addListener(listener)
            }
            drain(bridge)
            XCTAssertEqual(accepted, true)
            receivedActions = []
            fakePlayCommand.invokeRegisteredHandlers()
            XCTAssertEqual(receivedActions.count, 1)
        }
    }

    func testRegistersAfterNavigationWithoutCapacitorBridge() {
        plugin.perform(NSSelectorFromString("removeAllListeners:"), with: nil)
        drainMainQueue()
        addActionHandlerListener()
        registerLegacyActionHandler(action: "play")
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
    }

    func testCallQueuedByPreviousPageStaysRejected() {
        let bridge = makeBridge()
        var stale: Bool?
        var current: Bool?
        let oldPage = olderCall("pause") { stale = $0 }
        let newPage = olderCall("play") { current = $0 }
        bridge.dispatchQueue.suspend()
        bridge.dispatchQueue.async { [plugin] in plugin.setActionHandler(oldPage) }
        navigate(bridge)
        bridge.dispatchQueue.async { [plugin] in plugin.setActionHandler(newPage) }
        bridge.dispatchQueue.resume()
        drain(bridge)
        XCTAssertEqual(stale, false)
        XCTAssertTrue(fakePauseCommand.addedTokens.isEmpty)
        XCTAssertEqual(current, true)
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
    }

    func testPublicRemovalResolvesAfterCommandTeardown() {
        let bridge = makeBridge()
        let originallyEnabled = fakePlayCommand.isEnabled
        defer { fakePlayCommand.isEnabled = originallyEnabled }
        fakePlayCommand.isEnabled = false
        registerActionHandler(action: "play")
        XCTAssertTrue(fakePlayCommand.isEnabled)
        var enabledWhenResolved: Bool?
        let removal = makePluginCall(
            callbackId: "removal", methodName: "removeAllListeners", options: [:],
            success: { _, _ in enabledWhenResolved = self.fakePlayCommand.isEnabled },
            error: { _ in XCTFail("Removal failed") }
        )
        bridge.dispatchQueue.async { [plugin] in plugin.removeAllListeners(removal) }
        drain(bridge)
        XCTAssertEqual(enabledWhenResolved, false)
        XCTAssertFalse(plugin.hasListeners("actionHandler"))
    }

    func testRegistersAgainRightAfterItsOwnPublicRemoval() {
        let bridge = makeBridge()
        var accepted: Bool?
        let register = olderCall("play") { accepted = $0 }
        let removal = makePluginCall(
            callbackId: "removal", methodName: "removeAllListeners", options: [:],
            success: { _, _ in }, error: { _ in XCTFail("Removal failed") }
        )
        bridge.dispatchQueue.async { [plugin] in
            plugin.removeAllListeners(removal)
            plugin.setActionHandler(register)
        }
        drain(bridge)
        XCTAssertEqual(accepted, true)
        XCTAssertTrue(plugin.testingHasRegisteredRemoteTarget("play"))
    }
}
