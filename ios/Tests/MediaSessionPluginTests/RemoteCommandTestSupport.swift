import MediaPlayer
@testable import MediaSessionPlugin

final class RecordingRemoteCommandTargetRemover: RemoteCommandTargetRemoving {
    private let production: MPRemoteCommandTargetRemover
    private(set) var removeTargetInvocations: [Any] = []

    init(command: MPRemoteCommand) {
        production = MPRemoteCommandTargetRemover(command: command)
    }

    func removeTarget(_ token: Any) {
        production.removeTarget(token)
        removeTargetInvocations.append(token)
    }
}

enum RemoteCommandTestSupport {
  /// Invokes handlers attached to the command the same way MediaPlayer does internally.
  static func invokeHandlers(on command: MPRemoteCommand, event: NSObject = NSObject()) {
      guard command.isEnabled else {
          return
      }
      let selector = NSSelectorFromString("invokeCommandWithEvent:")
      guard command.responds(to: selector) else {
          return
      }
      _ = command.perform(selector, with: event)
  }

  static func playCommandAttachedTargetCount() -> Int {
      let command = MPRemoteCommandCenter.shared().playCommand
      return (command.value(forKey: "targets") as? [Any])?.count ?? -1
  }
}