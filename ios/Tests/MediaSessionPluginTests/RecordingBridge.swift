import Capacitor
import WebKit

final class RecordingBridge: NSObject, CAPBridgeProtocol {
    var onSignal: (() -> Void)?
    private(set) var signals: [String] = []

    func triggerWindowJSEvent(eventName: String, data: String) {
        onSignal?()
        signals.append(eventName + data)
    }

    var viewController: UIViewController?
    var config: InstanceConfiguration { fatalError("Unused bridge configuration") }
    var webView: WKWebView?
    var notificationRouter: NotificationRouter { fatalError("Unused notification router") }
    var isSimEnvironment = false
    var isDevEnvironment = false
    var userInterfaceStyle: UIUserInterfaceStyle = .unspecified
    var autoRegisterPlugins = false
    var statusBarVisible = false
    var statusBarStyle: UIStatusBarStyle = .default
    var statusBarAnimation: UIStatusBarAnimation = .none

    func plugin(withName: String) -> CAPPlugin? { nil }
    private var saved: [String: CAPPluginCall] = [:]
    func saveCall(_ call: CAPPluginCall) { saved[call.callbackId] = call }
    func savedCall(withID: String) -> CAPPluginCall? { saved[withID] }
    func releaseCall(_ call: CAPPluginCall) { releaseCall(withID: call.callbackId) }
    func releaseCall(withID: String) { saved.removeValue(forKey: withID) }
    func evalWithPlugin(_ plugin: CAPPlugin, js script: String) {}
    func eval(js script: String) {}
    func triggerJSEvent(eventName: String, target: String) {}
    func triggerJSEvent(eventName: String, target: String, data: String) {}
    func triggerWindowJSEvent(eventName: String) {}
    func triggerDocumentJSEvent(eventName: String) {}
    func triggerDocumentJSEvent(eventName: String, data: String) {}
    func localURL(fromWebURL webURL: URL?) -> URL? { nil }
    func portablePath(fromLocalURL localURL: URL?) -> URL? { nil }
    func setServerBasePath(_ path: String) {}
    func registerPluginType(_ pluginType: CAPPlugin.Type) {}
    func registerPluginInstance(_ pluginInstance: CAPPlugin) {}
    func registerCallInterceptor(_ name: String, handler: @escaping ([String: Any]) -> Void) {}
    func showAlertWith(title: String, message: String, buttonTitle: String) {}
}
