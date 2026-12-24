import MediaPlayer
import UIKit

/// The lock screen for a track the mixer plays, with its play, pause and seeking. Next and Previous are `RemoteControls`'. All on the main thread.
final class LockScreen {
  enum Press {
    case play, pause, toggle
    case seek(Double)
  }

  private let info = MPNowPlayingInfoCenter.default()
  private let center = MPRemoteCommandCenter.shared()
  private var targets: [(MPRemoteCommand, Any)] = []
  private var track: [String: Any]?

  /// Called for each button. Returns whether there was anything to do it to.
  var pressed: ((Press) -> Void)?

  func show(title: String, artist: String, album: String) {
    track = [
      MPMediaItemPropertyTitle: title,
      MPMediaItemPropertyArtist: artist,
      MPMediaItemPropertyAlbumTitle: album,
      MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
      MPNowPlayingInfoPropertyIsLiveStream: false,
    ]
    listen()
  }

  func setCover(_ path: String) {
    guard track != nil, let image = UIImage(contentsOfFile: path) else { return }
    let cover = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
    track?[MPMediaItemPropertyArtwork] = cover
    info.nowPlayingInfo?[MPMediaItemPropertyArtwork] = cover
  }

  /// Where the track is. The screen runs its own clock from there, at the track's `speed`.
  func update(position: Double, duration: Double, speed: Double) {
    guard var now = track else { return }
    now[MPMediaItemPropertyPlaybackDuration] = duration
    now[MPNowPlayingInfoPropertyElapsedPlaybackTime] = position
    now[MPNowPlayingInfoPropertyPlaybackRate] = speed
    now[MPNowPlayingInfoPropertyDefaultPlaybackRate] = 1.0
    info.nowPlayingInfo = now
  }

  func clear() {
    guard track != nil else { return }
    track = nil
    for (command, target) in targets {
      command.removeTarget(target)
      command.isEnabled = false
    }
    targets = []
    info.nowPlayingInfo = nil
  }

  /// Takes the buttons, afresh each time: the audio library clears everyone's targets when it lets go of the lock screen.
  private func listen() {
    for (command, target) in targets { command.removeTarget(target) }
    targets = [
      on(center.playCommand) { _ in .play },
      on(center.pauseCommand) { _ in .pause },
      on(center.togglePlayPauseCommand) { _ in .toggle },
      on(center.changePlaybackPositionCommand) { ($0 as? MPChangePlaybackPositionCommandEvent).map { .seek($0.positionTime) } },
    ]
  }

  private func on(_ command: MPRemoteCommand, _ press: @escaping (MPRemoteCommandEvent) -> Press?) -> (MPRemoteCommand, Any) {
    command.isEnabled = true
    let target = command.addTarget { [weak self] event in
      guard let self, let press = press(event) else { return .commandFailed }
      self.pressed?(press)
      return .success
    }
    return (command, target)
  }
}
