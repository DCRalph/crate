import AVFoundation
import ExpoModulesCore

struct ScriptRecord: Record {
  @Field var out: Int = 0
  @Field var glide: Double = 0
  @Field var enters: Double = 0
  @Field var swap: Double = 0
  @Field var end: Double = 0
  @Field var cue: Double = 0
  @Field var speed: Double = 1
  @Field var rate: Double = 1
  @Field var outEase: Double = 4
  @Field var intoEase: Double = 4
  @Field var from: Double = 0
  @Field var step: Double = 0.05
  /// Five numbers a step: fader, low, mid, high, filter.
  @Field var outKnobs: [Double] = []
  @Field var intoKnobs: [Double] = []

  var script: Script {
    func table(_ values: [Double]) -> [Channel] {
      stride(from: 0, to: values.count - 4, by: 5).map { i in
        Channel(fader: Float(values[i]), low: Float(values[i + 1]), mid: Float(values[i + 2]), high: Float(values[i + 3]), filter: Float(values[i + 4]))
      }
    }
    return Script(out: out, glide: glide, enters: enters, swap: swap, end: end, cue: cue, speed: speed, rate: rate, outEase: outEase, intoEase: intoEase, from: from, step: step, outKnobs: table(outKnobs), intoKnobs: table(intoKnobs))
  }
}

struct ScreenRecord: Record {
  @Field var title: String = ""
  @Field var artist: String = ""
  @Field var album: String = ""
}

/**
 `Mixer` as the app has it: its audio session, the lock screen, calls and
 headphones coming and going. What plays, and which mix, is decided in
 JavaScript (`src/lib/mixer.ts`), which is told what becomes of it.
 */
public class MixerModule: Module {
  private let queue = DispatchQueue(label: "crate.mixer", qos: .userInteractive)
  private let files = DispatchQueue(label: "crate.mixer.files", qos: .userInitiated)
  /// Made with the first track, so that an app that never mixes has no engine.
  private var mixer: Mixer?
  private var timer: DispatchSourceTimer?
  private var pace = 0.0
  private var ticked = 0.0
  private var told = 0.0
  /// The deck with the current track: the one the lock screen is about.
  private var active = 0
  /// Counts loads by deck, so that a file opened too late is let go of.
  private var loads = [0, 0]
  /// Play was asked for while the track was still being opened.
  private var wanted = [false, false]
  /// A call took the sound, and gives it back.
  private var interrupted = false
  private let screen = LockScreen()
  private let ear = Ear()
  private var isListening = false
  /// False once the app has gone back to playing without the mixer. The phone's sound is then not its to give up.
  private var isInUse = false
  private var observers: [NSObjectProtocol] = []

  public func definition() -> ModuleDefinition {
    Name("Mixer")

    Events("onStatus", "onMix")

    OnDestroy {
      self.queue.sync {
        self.timer?.cancel()
        self.ear.stop()
        self.mixer?.engine.stop()
        self.mixer = nil
      }
      for observer in self.observers { NotificationCenter.default.removeObserver(observer) }
      DispatchQueue.main.async { [screen = self.screen] in screen.clear() }
    }

    Function("load") { (slot: Int, uri: URL) in
      self.run { self.load(slot, uri) }
    }

    Function("play") { (slot: Int) in
      self.run { self.play(slot) }
    }

    Function("pause") { (slot: Int) in
      self.run {
        self.interrupted = false
        self.pause(slot)
      }
    }

    Function("seek") { (slot: Int, seconds: Double) in
      self.run { self.mixer?.seek(slot, to: seconds) }
    }

    Function("setVolume") { (slot: Int, volume: Double) in
      self.run { self.mixer?.setLevel(slot, Float(volume)) }
    }

    // A hand on one of a deck's knobs, numbered as `look` gives them, and off all of them.
    Function("hold") { (slot: Int, knob: Int, value: Double) in
      self.run { self.mixer?.hold(slot, knob, at: Float(value)) }
    }

    Function("letGo") { (slot: Int) in
      self.run { self.mixer?.letGo(slot) }
    }

    // Lets go of both tracks, for when the phone goes back to playing without a mixer.
    Function("empty") {
      self.run {
        for slot in [0, 1] {
          self.loads[slot] += 1
          self.wanted[slot] = false
          self.mixer?.disarm(gently: false)
          self.mixer?.unload(slot)
        }
        self.isInUse = false
        self.mixer?.engine.pause()
        self.settle()
      }
    }

    Function("arm") { (script: ScriptRecord) in
      self.run {
        self.mixer?.arm(script.script)
        self.settle()
      }
    }

    Function("disarm") { (gently: Bool) in
      self.run {
        self.mixer?.disarm(gently: gently)
        self.settle()
      }
    }

    Function("hurry") {
      self.run { self.mixer?.hurry() }
    }

    // Both decks this moment, for drawing them: where, how fast and whether playing, then the ten knobs, where the mix would have them, and which are held.
    Function("look") { () -> [Double] in
      self.queue.sync {
        guard let mixer = self.mixer else { return [] }
        return [mixer.position(0), mixer.position(1), mixer.speed(0), mixer.speed(1), mixer.isPlaying(0) ? 1 : 0, mixer.isPlaying(1) ? 1 : 0] + mixer.channel(0).values + mixer.channel(1).values
          + mixer.planned(0).values + mixer.planned(1).values + (mixer.held(0) + mixer.held(1)).map { $0 ? 1 : 0 }
      }
    }

    // Whether what is played is kept for `heard`.
    Function("listen") { (on: Bool) in
      self.run {
        self.isListening = on
        self.attend()
      }
    }

    // The sound since the last call, as 16-bit samples in base64, and how many go in a second.
    Function("heard") { () -> [String: Any] in
      self.queue.sync { ["samples": self.ear.fresh().base64EncodedString(), "rate": self.mixer?.sampleRate ?? 48000] }
    }

    Function("showTrack") { (slot: Int, track: ScreenRecord) in
      self.run {
        self.active = slot
        DispatchQueue.main.async { self.screen.show(title: track.title, artist: track.artist, album: track.album) }
        self.updateScreen()
      }
    }

    Function("showCover") { (uri: URL) in
      DispatchQueue.main.async { self.screen.setCover(uri.path) }
    }

    Function("clearScreen") {
      DispatchQueue.main.async { self.screen.clear() }
    }
  }

  // MARK: On the queue

  /// Does something on the queue. What AVAudioEngine won't do it answers with an Objective-C exception, which Swift can't catch and which would end the app. Here it costs a moment's sound: a new engine takes over where the old one was.
  private func run(_ act: @escaping () -> Void) {
    queue.async { self.guarded(act) }
  }

  private func guarded(_ act: @escaping () -> Void) {
    do {
      try EXUtilities.catchException(act)
    } catch {
      NSLog("Mixer: %@", error.localizedDescription)
      guard let mixer else { return }
      ear.stop()
      do {
        try EXUtilities.catchException { self.restart(mixer, rebuilding: true) }
      } catch {
        // Not that either. The next track gets a mixer of its own.
        self.mixer = nil
        settle()
      }
    }
  }

  private func ready() -> Mixer {
    if let mixer { return mixer }
    let mixer = Mixer()
    mixer.ended = { [weak self] work in self?.run(work) }
    mixer.onEvent = { [weak self] event in self?.happened(event) }
    self.mixer = mixer
    if observers.isEmpty { watch() }
    DispatchQueue.main.async {
      self.screen.pressed = { [weak self] press in self?.run { self?.pressed(press) } }
    }
    return mixer
  }

  private func load(_ slot: Int, _ uri: URL) {
    let mixer = ready()
    isInUse = true
    loads[slot] += 1
    wanted[slot] = false
    let load = loads[slot]
    mixer.unload(slot)
    // Finding the length of some files takes a while, which the other deck shouldn't wait for.
    files.async {
      let file = MixerModule.open(uri)
      let later = lead(of: uri)
      self.run {
        guard self.loads[slot] == load else { return }
        // One that can't be read is over before it began, and the queue moves on.
        guard let file else { return self.tell(slot, finished: true) }
        mixer.load(slot, file, lead: later)
        if self.wanted[slot] { self.play(slot) }
      }
    }
  }

  /// A track's file, or null if it can't be played. Some open and then can't be decoded, which a player would take for having played them, so the start is tried first.
  private static func open(_ uri: URL) -> AVAudioFile? {
    guard let file = try? AVAudioFile(forReading: uri), let start = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 4096) else { return nil }
    try? file.read(into: start)
    return start.frameLength > 0 ? file : nil
  }

  private func play(_ slot: Int) {
    guard let mixer else { return }
    guard mixer.isLoaded(slot) else { return wanted[slot] = true }
    wanted[slot] = false
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playback, mode: .default)
      try session.setActive(true)
      try mixer.play(slot)
      attend()
    } catch {
      // A call is on, say.
      tell(slot, finished: false)
    }
    settle()
  }

  private func pause(_ slot: Int) {
    wanted[slot] = false
    guard let mixer, mixer.isLoaded(slot) else { return }
    mixer.pause(slot)
    settle()
    rest()
  }

  /// Lets other apps have the sound back a moment after the last deck stops: as soon as expo-audio does, which the linked lock screen counts on.
  private func rest() {
    queue.asyncAfter(deadline: .now() + 0.1) {
      guard self.isInUse, let mixer = self.mixer, !mixer.isPlaying, !self.interrupted, !self.wanted.contains(true) else { return }
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
  }

  private func pressed(_ press: LockScreen.Press) {
    guard let mixer else { return }
    switch press {
    case .play: play(active)
    case .pause: pause(active)
    case .toggle: mixer.isPlaying(active) ? pause(active) : play(active)
    case .seek(let seconds):
      mixer.disarm(gently: false)
      mixer.seek(active, to: seconds)
      // The mix is off, and has to be worked out again from there.
      sendEvent("onMix", ["state": "sought", "position": seconds])
    }
  }

  private func happened(_ event: Mixer.Event) {
    switch event {
    case .status(let slot, let finished): tell(slot, finished: finished)
    case .started: sendEvent("onMix", ["state": "started", "position": 0])
    case .swapped:
      active = 1 - active
      sendEvent("onMix", ["state": "swapped", "position": mixer?.position(active) ?? 0])
    case .done(let made): sendEvent("onMix", ["state": made ? "done" : "dropped", "position": 0])
    }
  }

  private func tell(_ slot: Int, finished: Bool) {
    guard let mixer else { return }
    if finished { rest() }
    sendEvent("onStatus", [
      "slot": slot,
      "currentTime": mixer.position(slot),
      "duration": mixer.duration(slot),
      "playing": mixer.isPlaying(slot),
      "isLoaded": mixer.isLoaded(slot),
      "didJustFinish": finished,
    ])
    if slot == active { updateScreen() }
  }

  private func updateScreen() {
    guard let mixer else { return }
    let (position, duration, speed) = (mixer.position(active), mixer.duration(active), mixer.isPlaying(active) ? mixer.speed(active) : 0)
    DispatchQueue.main.async { self.screen.update(position: position, duration: duration, speed: speed) }
  }

  private func attend() {
    if isListening, let mixer { ear.start(on: mixer.output) } else { ear.stop() }
  }

  /// Sets the clock by what there is to do: often while a mix moves, now and then while a track plays, and not at all when nothing does.
  private func settle() {
    let pace = mixer.map { $0.isBusy ? 0.01 : $0.isPlaying ? 0.25 : 0 } ?? 0
    guard pace != self.pace else { return }
    self.pace = pace
    timer?.cancel()
    timer = nil
    guard pace > 0 else { return }
    ticked = CACurrentMediaTime()
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now() + pace, repeating: pace, leeway: .milliseconds(pace < 0.1 ? 1 : 50))
    timer.setEventHandler { [weak self] in
      guard let self, let mixer = self.mixer else { return }
      let now = CACurrentMediaTime()
      self.guarded { mixer.tick(now - self.ticked) }
      self.ticked = now
      if now - self.told > 0.45, mixer.isPlaying(self.active) {
        self.told = now
        self.tell(self.active, finished: false)
      }
      self.settle()
    }
    timer.resume()
    self.timer = timer
  }

  private func watch() {
    let center = NotificationCenter.default
    func on(_ name: Notification.Name, _ act: @escaping (Notification) -> Void) {
      observers.append(center.addObserver(forName: name, object: nil, queue: nil) { [weak self] note in self?.run { act(note) } })
    }
    on(AVAudioSession.interruptionNotification) { [weak self] note in
      guard let self, let mixer = self.mixer, let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt else { return }
      if AVAudioSession.InterruptionType(rawValue: raw) == .began {
        guard mixer.isOn(self.active) else { return }
        self.pause(self.active)
        self.interrupted = true
      } else if self.interrupted {
        self.interrupted = false
        if AVAudioSession.InterruptionOptions(rawValue: note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0).contains(.shouldResume) { self.play(self.active) }
      }
    }
    // Headphones pulled out: nobody wants the speaker instead.
    on(AVAudioSession.routeChangeNotification) { [weak self] note in
      guard let self, let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt, AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable, self.mixer?.isOn(self.active) == true else { return }
      self.pause(self.active)
    }
    on(.AVAudioEngineConfigurationChange) { [weak self] note in
      guard let self, let mixer = self.mixer, note.object as? AVAudioEngine === mixer.engine else { return }
      self.restart(mixer, rebuilding: false)
    }
    on(AVAudioSession.mediaServicesWereResetNotification) { [weak self] _ in
      guard let self, let mixer = self.mixer else { return }
      self.ear.stop()
      self.restart(mixer, rebuilding: true)
    }
  }

  private func restart(_ mixer: Mixer, rebuilding: Bool) {
    do {
      if mixer.isOn(active) { try AVAudioSession.sharedInstance().setActive(true) }
      try mixer.restart(rebuilding: rebuilding)
      attend()
    } catch {
      mixer.pause(active)
    }
    tell(active, finished: false)
    settle()
  }
}
