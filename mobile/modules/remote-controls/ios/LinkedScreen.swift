import AVFoundation
import ExpoModulesCore
import MediaPlayer

struct LinkedCover: Record {
  @Field var uri: String = ""
  @Field var headers: [String: String] = [:]
}

/// What the device the phone is linked to has on.
struct LinkedTrack: Record {
  @Field var title: String = ""
  @Field var artist: String = ""
  @Field var album: String = ""
  @Field var cover: LinkedCover = LinkedCover()
  /// Seconds.
  @Field var duration: Double = 0
  @Field var position: Double = 0
  @Field var playing: Bool = false
  /// Asked to play, with no sound yet: its clock stands still.
  @Field var loading: Bool = false
  /// Whether to hold on to the lock screen, and with it keep the app running.
  @Field var hold: Bool = false
}

/**
 The lock screen while the phone is linked to another device: that device's
 track, and buttons that JavaScript passes on to it (`src/lib/lock-screen.ts`).

 iOS only gives the lock screen to an app that is playing sound, and stops one
 that isn't once the phone is locked. So the phone plays silence for as long
 as the lock screen is held. Everything here runs on the main thread.
 */
final class LinkedScreen {
  /// Called with the event for a button pressed.
  var pressed: ((String, [String: Any]) -> Void)?

  private let info = MPNowPlayingInfoCenter.default()
  private let center = MPRemoteCommandCenter.shared()
  private var targets: [(MPRemoteCommand, Any)] = []
  private var observers: [NSObjectProtocol] = []
  private var silence: AVAudioPlayer?
  private var holds = false
  /// Something else took the sound: a call, or another app. It isn't taken back until that ends, or the person comes back to Crate.
  private var interrupted = false
  private var artwork: (uri: String, image: MPMediaItemArtwork?)?

  func show(_ track: LinkedTrack) {
    listen()
    holds = track.hold
    if holds { start() } else { silence?.pause() }

    var now: [String: Any] = [
      MPMediaItemPropertyTitle: track.title,
      MPMediaItemPropertyArtist: track.artist,
      MPMediaItemPropertyAlbumTitle: track.album,
      MPMediaItemPropertyPlaybackDuration: track.duration,
      MPNowPlayingInfoPropertyElapsedPlaybackTime: track.position,
      MPNowPlayingInfoPropertyPlaybackRate: track.playing && !track.loading ? 1.0 : 0.0,
      MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
      MPNowPlayingInfoPropertyIsLiveStream: false,
    ]
    if artwork?.uri != track.cover.uri { fetch(track.cover) }
    if let image = artwork?.image { now[MPMediaItemPropertyArtwork] = image }
    info.nowPlayingInfo = now
    // Said outright: the silence plays on while the other device is paused.
    info.playbackState = track.playing ? .playing : .paused
  }

  func hide() {
    holds = false
    interrupted = false
    silence?.pause()
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
    observers = []
    for (command, target) in targets {
      command.removeTarget(target)
      command.isEnabled = false
    }
    targets = []
    artwork = nil
    info.nowPlayingInfo = nil
    // Back to the system working it out from the sound, which is what the audio library counts on.
    info.playbackState = .unknown
  }

  private func start() {
    guard !interrupted, silence?.isPlaying != true else { return }
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playback, mode: .default)
      try session.setActive(true)
      if silence == nil {
        silence = try AVAudioPlayer(data: Self.silentSecond)
        silence?.numberOfLoops = -1
      }
      silence?.play()
    } catch {
      // A call is on, say. It is tried again with the next change.
    }
  }

  /// Takes the buttons, afresh each time: the audio library clears everyone's targets when it lets go of the lock screen.
  private func listen() {
    for (command, target) in targets { command.removeTarget(target) }
    targets = [
      on(center.playCommand, "onPlay"),
      on(center.pauseCommand, "onPause"),
      on(center.togglePlayPauseCommand, "onToggle"),
      on(center.changePlaybackPositionCommand, "onSeek"),
    ]
    guard observers.isEmpty else { return }
    observers = [
      NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
        guard let self, let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt else { return }
        if AVAudioSession.InterruptionType(rawValue: raw) == .began {
          self.interrupted = true
        } else if AVAudioSession.InterruptionOptions(rawValue: note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0).contains(.shouldResume) {
          self.takeBack()
        }
      },
      NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
        self?.takeBack()
      },
    ]
  }

  private func takeBack() {
    interrupted = false
    if holds { start() }
  }

  private func on(_ command: MPRemoteCommand, _ event: String) -> (MPRemoteCommand, Any) {
    command.isEnabled = true
    let target = command.addTarget { [weak self] pressed in
      guard let self else { return .commandFailed }
      // Straight away, not when JavaScript answers: iOS may have woken the app just for this, and would stop it again.
      if event == "onPlay" || event == "onToggle" {
        self.interrupted = false
        self.start()
      }
      let position = (pressed as? MPChangePlaybackPositionCommandEvent)?.positionTime
      self.pressed?(event, position.map { ["position": $0] } ?? [:])
      return .success
    }
    return (command, target)
  }

  private func fetch(_ cover: LinkedCover) {
    artwork = (cover.uri, nil)
    guard let url = URL(string: cover.uri) else { return }
    var request = URLRequest(url: url)
    for (name, value) in cover.headers { request.setValue(value, forHTTPHeaderField: name) }
    URLSession.shared.dataTask(with: request) { [weak self] data, _, _ in
      guard let data, let image = UIImage(data: data) else { return }
      DispatchQueue.main.async {
        // Another track may have come on meanwhile, or the phone been unlinked.
        guard let self, self.artwork?.uri == cover.uri else { return }
        let picture = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
        self.artwork = (cover.uri, picture)
        self.info.nowPlayingInfo?[MPMediaItemPropertyArtwork] = picture
      }
    }.resume()
  }

  /// One second of nothing, as a WAV file: 8 kHz, 16-bit, one channel.
  private static let silentSecond: Data = {
    let rate: UInt32 = 8000
    let size = rate * 2
    var wav = Data()
    func add<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { wav.append(contentsOf: $0) } }
    wav.append(contentsOf: Array("RIFF".utf8)); add(36 + size); wav.append(contentsOf: Array("WAVEfmt ".utf8))
    add(UInt32(16)); add(UInt16(1)); add(UInt16(1)); add(rate); add(rate * 2); add(UInt16(2)); add(UInt16(16))
    wav.append(contentsOf: Array("data".utf8)); add(size)
    wav.append(Data(count: Int(size)))
    return wav
  }()
}
