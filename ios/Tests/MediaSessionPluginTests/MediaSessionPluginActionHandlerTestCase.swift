import Capacitor
import MediaPlayer
import XCTest
@testable import MediaSessionPlugin

@MainActor
class MediaSessionPluginActionHandlerTestCase: XCTestCase {
    private var currentPlugin: MediaSessionPlugin?
    var plugin: MediaSessionPlugin {
        guard let currentPlugin else {
            fatalError("Plugin is only available during a test")
        }
        return currentPlugin
    }
    var receivedActions: [[String: Any]] = []
    let targetSpy = MediaSessionPlugin.TestingRemoteCommandTargetSpy()
    lazy var fakePlayCommand = RecordingRemoteCommand(MPRemoteCommandCenter.shared().playCommand)
    lazy var fakePauseCommand = RecordingRemoteCommand(MPRemoteCommandCenter.shared().pauseCommand)
    private var sharedHostTokens: [(RemoteCommandRegistering, Any)] = []
    private var enabledCommands: [(command: MPRemoteCommand, isEnabled: Bool)] = []
    private var originalNowPlayingInfo: [String: Any]?

    override func setUp() {
        super.setUp()
        receivedActions = []
        sharedHostTokens = []
        saveSharedMediaState()
        currentPlugin = MediaSessionPlugin()
        plugin.testingRemoteCommandTargetSpy = targetSpy
        plugin.testingRemoteCommandForAction = { [weak self] action in
            switch action {
            case "play":
                return self?.fakePlayCommand
            case "pause":
                return self?.fakePauseCommand
            default:
                return nil
            }
        }
        plugin.eventListeners = NSMutableDictionary()
        addActionHandlerListener()
    }

    override func tearDown() {
        for (command, token) in sharedHostTokens {
            command.removeTarget(token)
        }
        sharedHostTokens.removeAll()
        plugin.testingRemoteCommandForAction = nil
        currentPlugin = nil
        restoreSharedMediaState()
        super.tearDown()
    }

    // MediaPlayer shares these with every other test in the process.
    private func saveSharedMediaState() {
        let center = MPRemoteCommandCenter.shared()
        let commands = [
            center.playCommand, center.pauseCommand, center.nextTrackCommand, center.previousTrackCommand,
            center.skipForwardCommand, center.skipBackwardCommand, center.stopCommand,
            center.changePlaybackPositionCommand
        ]
        enabledCommands = commands.map { ($0, $0.isEnabled) }
        originalNowPlayingInfo = MPNowPlayingInfoCenter.default().nowPlayingInfo
    }

    private func restoreSharedMediaState() {
        for (command, isEnabled) in enabledCommands {
            command.isEnabled = isEnabled
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = originalNowPlayingInfo
    }

    func addSharedHostTarget(
        on command: RemoteCommandRegistering,
        handler: @escaping (MPRemoteCommandEvent?) -> MPRemoteCommandHandlerStatus = { _ in .success }
    ) -> Any {
        let token = command.registerTarget(handler: handler)
        sharedHostTokens.append((command, token))
        return token
    }

    func addActionHandlerListener() {
        plugin.addListener(makeActionHandlerListener())
    }

    func makeActionHandlerListener() -> CAPPluginCall {
        makePluginCall(
            callbackId: "action-handler-test-listener",
            methodName: "addListener",
            options: ["eventName": "actionHandler"],
            success: { result, _ in
                guard let payload = result?.data as? [String: Any] else {
                    return
                }
                self.receivedActions.append(payload)
            },
            error: { _ in
                XCTFail("actionHandler listener failed")
            }
        )
    }

    func registerLegacyActionHandler(action: String) {
        let settled = expectation(description: "legacy register \(action)")
        let call = makePluginCall(
            callbackId: "legacy-set-action-\(action)-\(UUID().uuidString)",
            methodName: "setActionHandler",
            options: ["action": action],
            success: { _, _ in
                settled.fulfill()
            },
            error: { _ in
                XCTFail("legacy setActionHandler failed for \(action)")
                settled.fulfill()
            }
        )
        plugin.setActionHandler(call)
        wait(for: [settled], timeout: 1)
    }

    func registerActionHandler(action: String, afterBackgroundReset reset: CAPPluginCall? = nil) {
        let expectedGeneration = reset == nil
            ? plugin.listenerSnapshot().installed
            : plugin.listenerSnapshot().reset + 1
        let settled = expectation(description: "register \(action)")
        let call = makePluginCall(
            callbackId: "set-action-\(action)-\(UUID().uuidString)",
            methodName: "setActionHandler",
            options: ["action": action, "enabled": true, "expectedGeneration": Int(expectedGeneration)],
            // A registration can settle after its test has already failed and released its plugin.
            success: { [plugin] result, _ in
                let payload = result?.data as? [String: Any]
                XCTAssertEqual(payload?["generation"] as? UInt64, expectedGeneration)
                XCTAssertEqual(payload?["resetGeneration"] as? UInt64, plugin.listenerSnapshot().reset)
                settled.fulfill()
            },
            error: { _ in
                XCTFail("setActionHandler failed for \(action)")
                settled.fulfill()
            }
        )
        if let reset = reset {
            let listener = makeActionHandlerListener()
            DispatchQueue.global(qos: .userInitiated).async { [plugin] in
                plugin.removeAllListeners(reset)
                plugin.addListener(listener)
                plugin.setActionHandler(call)
            }
        } else {
            plugin.setActionHandler(call)
        }
        wait(for: [settled], timeout: 1)
    }

    func removeActionHandler(action: String) {
        let settled = expectation(description: "remove \(action)")
        let call = makePluginCall(
            callbackId: "remove-action-\(action)",
            methodName: "setActionHandler",
            options: ["action": action, "enabled": false],
            success: { _, _ in
                settled.fulfill()
            },
            error: { _ in
                XCTFail("removeActionHandler failed for \(action)")
                settled.fulfill()
            }
        )
        plugin.setActionHandler(call)
        wait(for: [settled], timeout: 1)
    }

    func drainMainQueue() {
        let drained = expectation(description: "main queue drained")
        DispatchQueue.main.async {
            drained.fulfill()
        }
        wait(for: [drained], timeout: 1)
    }

    func makePluginCall(
        callbackId: String,
        methodName: String,
        options: [String: Any],
        success: @escaping CAPPluginCallSuccessHandler,
        error: @escaping CAPPluginCallErrorHandler
    ) -> CAPPluginCall {
        guard
            let call = CAPPluginCall(
                callbackId: callbackId,
                methodName: methodName,
                options: options,
                success: success,
                error: error
            )
        else {
            XCTFail("Failed to create CAPPluginCall for \(methodName)")
            fatalError("CAPPluginCall init returned nil")
        }
        return call
    }
}
