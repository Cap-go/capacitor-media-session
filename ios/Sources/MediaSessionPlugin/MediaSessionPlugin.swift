import Capacitor
import Foundation
import MediaPlayer

protocol RemoteCommandControlling: AnyObject {
    var isEnabled: Bool { get set }
    func addTarget(handler: @escaping (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus) -> Any
    func removeTarget(_ target: Any?)
}

extension MPRemoteCommand: RemoteCommandControlling {}

@objc(MediaSessionPlugin)
public class MediaSessionPlugin: CAPPlugin, CAPBridgedPlugin {
    private static let danglingCallbackId = "-1"
    static let metadataKeys: [String] = [
        MPMediaItemPropertyTitle,
        MPMediaItemPropertyArtist,
        MPMediaItemPropertyAlbumTitle,
        MPMediaItemPropertyArtwork
    ]

    private let pluginVersion: String = "9.0.4"
    public let identifier = "MediaSessionPlugin"
    public let jsName = "MediaSession"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setMetadata", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPlaybackState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setActionHandler", returnType: CAPPluginReturnCallback),
        CAPPluginMethod(name: "setPositionState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPluginVersion", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getDiagnosticState", returnType: CAPPluginReturnPromise)
    ]

    var nowPlayingInfo: [String: Any] = [:]
    private var actionHandlerCalls: [String: CAPPluginCall] = [:]
    private var commandTargets: [String: Any] = [:]
    private var commandObjects: [String: RemoteCommandControlling] = [:]
    private(set) var metadataRequestId: UInt64 = 0

    deinit {
        for (action, token) in commandTargets {
            commandObjects[action]?.removeTarget(token)
        }
        commandTargets.removeAll()
        commandObjects.removeAll()
        for call in actionHandlerCalls.values {
            call.keepAlive = false
            bridge?.releaseCall(withID: call.callbackId)
        }
        actionHandlerCalls.removeAll()
    }

    /// Sets the Now Playing metadata (title, artist, album, artwork), replacing prior metadata fields.
    @objc func setMetadata(_ call: CAPPluginCall) {
        let title = call.getString("title")
        let artist = call.getString("artist")
        let album = call.getString("album")
        let artworkSrc: String? = {
            guard let artworkArray = call.getArray("artwork"),
                  let firstArtwork = artworkArray.first as? [String: Any],
                  let src = firstArtwork["src"] as? String else {
                return nil
            }
            return src
        }()

        DispatchQueue.main.async {
            let requestId = self.beginMetadataUpdate(title: title, artist: artist, album: album)

            guard let src = artworkSrc else {
                call.resolve()
                return
            }

            self.loadArtwork(from: src) { image in
                if let image = image {
                    let artwork = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
                    self.applyLoadedArtwork(artwork, for: requestId)
                }
                call.resolve()
            }
        }
    }

    /// Updates the playback state (playing/paused/none).
    @objc func setPlaybackState(_ call: CAPPluginCall) {
        guard let stateString = call.getString("playbackState") else {
            call.reject("playbackState is required")
            return
        }

        DispatchQueue.main.async {
            var info = self.nowPlayingInfo

            switch stateString {
            case "playing":
                info[MPNowPlayingInfoPropertyPlaybackRate] = 1.0
            case "paused":
                info[MPNowPlayingInfoPropertyPlaybackRate] = 0.0
            default:
                info[MPNowPlayingInfoPropertyPlaybackRate] = 0.0
            }

            // Keep a default rate so lockscreen scrub remains interactive even while paused.
            info[MPNowPlayingInfoPropertyDefaultPlaybackRate] = 1.0

            self.updateNowPlayingInfo(info)
            call.resolve()
        }
    }

    /// Registers, replaces, or removes a native handler for a media session action.
    @objc func setActionHandler(_ call: CAPPluginCall) {
        guard let action = call.getString("action") else {
            call.reject("action is required")
            return
        }

        let hasHandler = !call.callbackId.isEmpty && call.callbackId != Self.danglingCallbackId

        DispatchQueue.main.async {
            guard let command = self.remoteCommand(for: action, in: .shared()) else {
                call.reject("Unsupported action: \(action)")
                return
            }
            self.applyActionHandler(action: action, call: hasHandler ? call : nil, command: command)
        }
    }

    /// Updates playback position state (duration, position, playbackRate).
    @objc func setPositionState(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var info = self.nowPlayingInfo

            if let duration = call.getDouble("duration") {
                info[MPMediaItemPropertyPlaybackDuration] = max(0, duration)
            }
            if let position = call.getDouble("position") {
                let duration = (info[MPMediaItemPropertyPlaybackDuration] as? Double) ?? call.getDouble("duration") ?? 0
                let clampedPosition = max(0, min(position, max(0, duration)))
                info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = clampedPosition
            }
            if let playbackRate = call.getDouble("playbackRate") {
                info[MPNowPlayingInfoPropertyPlaybackRate] = playbackRate
            }
            info[MPNowPlayingInfoPropertyDefaultPlaybackRate] = 1.0

            self.updateNowPlayingInfo(info)
            call.resolve()
        }
    }

    /// Returns the native plugin version.
    @objc func getPluginVersion(_ call: CAPPluginCall) {
        call.resolve(["version": self.pluginVersion])
    }

    @objc func getDiagnosticState(_ call: CAPPluginCall) {
        call.resolve(["orphanMediaButtonGuardCount": 0])
    }

    func applyActionHandler(
        action: String,
        call: CAPPluginCall?,
        command: RemoteCommandControlling
    ) {
        if let existingToken = commandTargets.removeValue(forKey: action) {
            (commandObjects.removeValue(forKey: action) ?? command).removeTarget(existingToken)
        }
        if let existingCall = actionHandlerCalls.removeValue(forKey: action) {
            existingCall.keepAlive = false
            bridge?.releaseCall(withID: existingCall.callbackId)
        }

        guard let call = call else {
            command.isEnabled = false
            return
        }

        call.keepAlive = true
        actionHandlerCalls[action] = call
        command.isEnabled = true

        let token = command.addTarget { [weak self] event in
            guard let self = self else {
                return .commandFailed
            }
            if action == "seekto" {
                guard let positionEvent = event as? MPChangePlaybackPositionCommandEvent else {
                    return .commandFailed
                }
                self.dispatchAction(action: action, seekTime: positionEvent.positionTime)
                return .success
            }
            self.dispatchAction(action: action)
            return .success
        }
        commandTargets[action] = token
        commandObjects[action] = command
    }

    func dispatchAction(action: String, seekTime: TimeInterval? = nil) {
        var data: [String: Any] = ["action": action]
        if let seekTime = seekTime {
            data["seekTime"] = seekTime
        }
        actionHandlerCalls[action]?.resolve(data)
        notifyListeners("actionHandler", data: data)
    }

    @discardableResult
    func beginMetadataUpdate(
        title: String?,
        artist: String?,
        album: String?,
        artwork: MPMediaItemArtwork? = nil
    ) -> UInt64 {
        metadataRequestId &+= 1
        applyMetadata(title: title, artist: artist, album: album, artwork: artwork)
        return metadataRequestId
    }

    func applyMetadata(
        title: String?,
        artist: String?,
        album: String?,
        artwork: MPMediaItemArtwork?
    ) {
        var info = nowPlayingInfo
        for key in Self.metadataKeys {
            info.removeValue(forKey: key)
        }
        if let title = title {
            info[MPMediaItemPropertyTitle] = title
        }
        if let artist = artist {
            info[MPMediaItemPropertyArtist] = artist
        }
        if let album = album {
            info[MPMediaItemPropertyAlbumTitle] = album
        }
        if let artwork = artwork {
            info[MPMediaItemPropertyArtwork] = artwork
        }
        nowPlayingInfo = info
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nowPlayingInfo.isEmpty ? nil : nowPlayingInfo
    }

    @discardableResult
    func applyLoadedArtwork(_ artwork: MPMediaItemArtwork, for requestId: UInt64) -> Bool {
        guard requestId == metadataRequestId else {
            return false
        }
        var info = nowPlayingInfo
        info[MPMediaItemPropertyArtwork] = artwork
        nowPlayingInfo = info
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nowPlayingInfo
        return true
    }
}

extension MediaSessionPlugin {
    func remoteCommand(for action: String, in commandCenter: MPRemoteCommandCenter) -> MPRemoteCommand? {
        switch action {
        case "play":
            return commandCenter.playCommand
        case "pause":
            return commandCenter.pauseCommand
        case "nexttrack":
            return commandCenter.nextTrackCommand
        case "previoustrack":
            return commandCenter.previousTrackCommand
        case "seekforward":
            return commandCenter.skipForwardCommand
        case "seekbackward":
            return commandCenter.skipBackwardCommand
        case "stop":
            return commandCenter.stopCommand
        case "seekto":
            return commandCenter.changePlaybackPositionCommand
        default:
            return nil
        }
    }

    func loadArtwork(from urlString: String, completion: @escaping (UIImage?) -> Void) {
        guard let url = URL(string: urlString) else {
            completion(nil)
            return
        }

        if url.isFileURL {
            if let image = UIImage(contentsOfFile: url.path) {
                completion(image)
            } else {
                completion(nil)
            }
            return
        }

        URLSession.shared.dataTask(with: url) { data, _, _ in
            guard let data = data, let image = UIImage(data: data) else {
                DispatchQueue.main.async {
                    completion(nil)
                }
                return
            }
            DispatchQueue.main.async {
                completion(image)
            }
        }.resume()
    }

    func updateNowPlayingInfo(_ info: [String: Any]) {
        nowPlayingInfo.merge(info) { _, new in new }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nowPlayingInfo
    }
}
