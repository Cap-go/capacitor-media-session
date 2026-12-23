import Capacitor
import Foundation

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
        tearDownAllRemoteCommandTargets()
    }

    func testingResetProductionRemoveTargetCount() {
        testingRecordedProductionRemoveTargetCount = 0
    }

    func testingSimulateBridgeResetRemoveAllListeners(_ call: CAPPluginCall) {
        removeAllListeners(call)
    }

    func testingHasRegisteredRemoteTarget(_ action: String) -> Bool {
        return actionTargetTokens[action] != nil
    }

    func testingInvokeRemoteCommand(_ action: String) {
        registeredActionEmitters[action]?()
    }
}