import Capacitor
import Foundation

#if DEBUG
extension MediaSessionPlugin {
    final class TestingRemoteCommandTargetSpy {
        private(set) var addedTargets: [(action: String, token: Any)] = []
        private(set) var removedTargets: [(action: String, token: Any)] = []

        func recordAdd(action: String, token: Any) {
            addedTargets.append((action, token))
        }

        func recordRemove(action: String, token: Any) {
            removedTargets.append((action, token))
        }
    }

    func testingTearDownAllRemoteCommandTargets() {
        bumpRemoteCommandConfigurationGeneration()
        tearDownAllRemoteCommandTargets()
    }

    func testingSimulateBridgeResetRemoveAllListeners(_ call: CAPPluginCall) {
        removeAllListeners(call)
    }

    func testingHasRegisteredRemoteTarget(_ action: String) -> Bool {
        return actionTargetTokens[action] != nil
    }

    func testingInvokeRemoteCommand(_ action: String) {
        _ = actionTargetTokens[action]?.handler(nil)
    }

    func testingInvokePlayRemoteCommandViaProductionEmitters() {
        testingInvokeRemoteCommand("play")
    }

    func testingNetAddedPlayRemoteTargets(spy: TestingRemoteCommandTargetSpy) -> Int {
        let adds = spy.addedTargets.filter { $0.action == "play" }.count
        let removes = spy.removedTargets.filter { $0.action == "play" }.count
        return adds - removes
    }
}
#endif
