import AVFoundation

/// Where one channel's knobs are: the fader (0 to 1), three EQ knobs in dB, and the filter (-1 closes a low-pass, 1 a high-pass).
struct Channel: Equatable {
  var fader: Float = 1
  var low: Float = 0
  var mid: Float = 0
  var high: Float = 0
  var filter: Float = 0

  static let flat = Channel()
  /// The knobs in the order JavaScript has them in.
  static let knobs: [WritableKeyPath<Channel, Float>] = [\.fader, \.low, \.mid, \.high, \.filter]
  var values: [Double] { Channel.knobs.map { Double(self[keyPath: $0]) } }
}

/**
 A mix from the track on one deck into the one waiting on the other, worked
 out in JavaScript (`src/lib/automix` of the server). Times are in seconds of
 the outgoing track, but `cue`, where the incoming one is at `swap`.
 */
struct Script {
  /// The deck it leaves.
  var out = 0
  /// When the outgoing track starts to move to `speed`, and when the incoming one starts from its very beginning.
  var glide = 0.0
  var enters = 0.0
  var swap = 0.0
  var end = 0.0
  var cue = 0.0
  /// The outgoing track's speed through the mix, and the incoming one's against it.
  var speed = 1.0
  var rate = 1.0
  /// Seconds each takes to go back to its own speed.
  var outEase = 4.0
  var intoEase = 4.0
  /// The knobs of both channels every `step` seconds from `from`.
  var from = 0.0
  var step = 0.1
  var outKnobs: [Channel] = []
  var intoKnobs: [Channel] = []

  func knobs(_ table: [Channel], at time: Double) -> Channel {
    guard let first = table.first, let last = table.last else { return .flat }
    let place = (time - from) / step
    guard place > 0 else { return first }
    guard place < Double(table.count - 1) else { return last }
    let (a, b, share) = (table[Int(place)], table[Int(place) + 1], Float(place - place.rounded(.down)))
    func between(_ x: Float, _ y: Float) -> Float { x + (y - x) * share }
    return Channel(fader: between(a.fader, b.fader), low: between(a.low, b.low), mid: between(a.mid, b.mid), high: between(a.high, b.high), filter: between(a.filter, b.filter))
  }

  /// Where the incoming track is when the outgoing one is at `time`. Below zero before it starts.
  func into(at time: Double) -> Double { cue + (time - swap) * rate }
}

/**
 Two decks through one mixer, for Automix: each a track's file, played at any
 speed with its pitch kept, through a three-band EQ, a filter and a fader. It
 runs a `Script` by itself, off the main thread, so a mix stays on the beat
 with the phone locked or the app busy.

 It knows nothing of the app or of iOS (`MixerModule` does), so it can be run
 anywhere AVAudioEngine does. Everything is called on one queue, which also
 calls `tick`.
 */
final class Mixer {
  enum Event {
    /// Something about a deck changed, or it is time to say again where it is.
    case status(Int, finished: Bool)
    /// The incoming track can be heard from here on.
    case started
    /// The incoming track is the current one.
    case swapped
    /// The mix is over: the last track is gone. `made` is false when it was called off, and the outgoing one plays on.
    case done(made: Bool)
  }

  private final class Deck {
    let player = AVAudioPlayerNode()
    let pitch = AVAudioUnitTimePitch()
    let eq = AVAudioUnitEQ(numberOfBands: 5)
    let fader = AVAudioMixerNode()
    var file: AVAudioFile?
    /// How much later the server has everything in the track than its file here does (`lead(of:)`). Every time in seconds is the server's.
    var lead = 0.0
    /// Where in the track the player's zero is, in seconds. Negative when silence was put before its start.
    var origin = 0.0
    /// What has gone into the unit, in seconds of the track, when it had given out `output` samples. The player's own count is only good to start from: it rounds with every buffer, and in half a minute is a tenth of a beat out.
    private var clock: (output: AVAudioFramePosition, given: Double)?
    /// The player's count when it last started, and how long after that it takes to be right, in seconds.
    private var began: AVAudioFramePosition?
    private static let settling = 0.4
    var isSettled: Bool { clock != nil }
    /// Where it was when last looked at, in seconds, for while the engine stands still.
    var last = 0.0
    /// Counts what was put on the player, so that the end of something taken off again is ignored.
    var turn = 0
    var isOn = false
    var isFinished = false
    /// Its track is on the player and none of it has been played.
    var isFresh = false
    var level: Float = 1
    /// Where the mix has the knobs.
    var channel = Channel.flat
    /// The knobs a hand has hold of, each where it was put. The mix leaves those alone.
    var held = [Float?](repeating: nil, count: Channel.knobs.count)
    /// Where the knobs really are.
    var heard: Channel {
      var channel = channel
      for (knob, value) in zip(Channel.knobs, held) { if let value { channel[keyPath: knob] = value } }
      return channel
    }
    /// The way back to its own speed: from where, at what speed, over how many seconds.
    var easing: (from: Double, speed: Double, seconds: Double)?
    /// What it plays at. The unit works in whole samples of a 512-sample step: asked for anything between, it plays the nearest and counts on as if it hadn't, and the beats drift.
    var speed: Double {
      get { steps / 512 }
      set { steps = (newValue * 512).rounded() }
    }
    private var steps = 512.0 {
      willSet { _ = given() }
      didSet { if steps != oldValue { pitch.rate = Float(steps / 512) } }
    }

    var duration: Double { file.map { Double($0.length) / $0.processingFormat.sampleRate + lead } ?? 0 }
    /// The unit switches itself off when it has nothing to do, at the track's own speed, and each time it goes off or on the bass drops out for a moment. A tenth of a cent sharp, which can't be heard, keeps it on.
    init() { pitch.pitch = 0.1 }

    /// What the deck runs at, whatever its file is in, and what its nodes count in.
    var rate = 44100.0

    /// What the unit has been given, in seconds of the track, and when that was. Null while nothing is being rendered.
    func given() -> (seconds: Double, at: AVAudioTime)? {
      guard isOn, let now = pitch.lastRenderTime, now.isSampleTimeValid else { return nil }
      if let clock {
        let seconds = clock.given + Double(now.sampleTime - clock.output) / rate * speed
        self.clock = (now.sampleTime, seconds)
        return (seconds, now)
      }
      guard let rendered = player.lastRenderTime, rendered.isSampleTimeValid || rendered.isHostTimeValid, let time = player.playerTime(forNodeTime: rendered), time.isSampleTimeValid, time.sampleTime >= 0 else { return nil }
      let seconds = origin + Double(time.sampleTime) / rate
      // As it starts the unit takes in more than it needs, so the count isn't one to go by yet.
      if began == nil { began = time.sampleTime }
      if Double(time.sampleTime - began!) > Deck.settling * rate { clock = (now.sampleTime, seconds) }
      return (seconds, now)
    }

    func resetClock() { (clock, began) = (nil, nil) }
  }

  /// Seconds before the incoming track is due that its player is started, on silence: long enough to bring the two in step unheard.
  private static let runUp = 1.5
  /// How quickly a track goes when a mix is cut short by hand, in seconds.
  private static let fade = 0.6
  /// The two ends of the filter knob, in Hz.
  private static let lowPassFloor: Float = 120
  private static let highPassCeiling: Float = 6000

  private(set) var engine = AVAudioEngine()
  private var decks = [Deck(), Deck()]
  private var sum = AVAudioMixerNode()
  private var limiter = Mixer.makeLimiter()
  /// Set for tests, where there is no hardware to say.
  private let offline: AVAudioFormat?
  /// What both decks run in, whatever their files are in.
  private var format = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 2)!

  private var script: Script?
  private var isStarted = false
  private var isSwapped = false
  private var glideFrom: (time: Double, speed: Double)?
  /// The mix was cut short by hand, `since` seconds ago: into the next track (`isHurried`), or back to the last.
  private var isHurried = false
  private var isDropped = false
  private var since = 0.0
  private var faded = Channel.flat

  /// Told of everything that happens, on the queue.
  var onEvent: ((Event) -> Void)?

  init(offline: AVAudioFormat? = nil) {
    self.offline = offline
    build()
  }

  /// Two at once can go past full scale, and would crackle. One alone never sets it off.
  private static func makeLimiter() -> AVAudioUnitEffect {
    AVAudioUnitEffect(audioComponentDescription: AudioComponentDescription(componentType: kAudioUnitType_Effect, componentSubType: kAudioUnitSubType_PeakLimiter, componentManufacturer: kAudioUnitManufacturer_Apple, componentFlags: 0, componentFlagsMask: 0))
  }

  /// Connects everything, once and for good, in one format. The players bring each file to that by themselves: connecting them afresh in the file's own is an exception while the engine runs, which ends the app.
  private func build() {
    if let offline { try? engine.enableManualRenderingMode(.offline, format: offline, maximumFrameCount: 4096) }
    let format = offline ?? Mixer.format(for: engine)
    self.format = format
    engine.attach(sum)
    engine.attach(limiter)
    engine.connect(sum, to: limiter, format: format)
    engine.connect(limiter, to: engine.mainMixerNode, format: format)
    for deck in decks {
      let kinds: [(AVAudioUnitEQFilterType, Float)] = [(.lowShelf, 220), (.parametric, 1000), (.highShelf, 3500), (.lowPass, 20000), (.highPass, 20)]
      for (band, (kind, frequency)) in zip(deck.eq.bands, kinds) {
        band.filterType = kind
        band.frequency = frequency
        band.bypass = false
      }
      deck.eq.bands[1].bandwidth = 2.2
      for node in [deck.player, deck.pitch, deck.eq, deck.fader] as [AVAudioNode] { engine.attach(node) }
      let chain = [deck.player, deck.pitch, deck.eq, deck.fader, sum]
      for (node, next) in zip(chain, chain.dropFirst()) { engine.connect(node, to: next, format: format) }
      deck.rate = format.sampleRate
      turn(deck, .flat)
    }
  }

  private static func format(for engine: AVAudioEngine) -> AVAudioFormat {
    let hardware = engine.outputNode.outputFormat(forBus: 0).sampleRate
    return AVAudioFormat(standardFormatWithSampleRate: hardware > 0 ? hardware : 48000, channels: 2)!
  }

  // MARK: The decks

  /// Puts a track on a deck, waiting at its start.
  func load(_ slot: Int, _ file: AVAudioFile, lead: Double = 0) {
    let deck = decks[slot]
    stop(deck)
    (deck.file, deck.lead) = (file, lead)
    letGo(deck)
    turn(deck, .flat)
    put(deck, at: 0)
    onEvent?(.status(slot, finished: false))
  }

  func unload(_ slot: Int) {
    stop(decks[slot])
    decks[slot].file = nil
    decks[slot].last = 0
  }

  /// Plays a deck on, or both decks of a mix that was paused. Throws when the sound can't be had: a call is on.
  func play(_ slot: Int) throws {
    guard decks[slot].file != nil else { return }
    if decks[slot].isFinished { put(decks[slot], at: 0) }
    let waiting = (isMixing ? decks : [decks[slot]]).filter { !$0.isOn && !$0.isFinished }
    // Put back where they stopped rather than let go again: only then are both decks of a mix sure to start together.
    for deck in waiting where !deck.isFresh { putBack(deck) }
    if !engine.isRunning { try engine.start() }
    for deck in waiting { start(deck) }
    onEvent?(.status(slot, finished: false))
  }

  /// Holds a deck where it is, and with it any mix. The engine stops once nothing plays.
  func pause(_ slot: Int) {
    let going = (isMixing ? decks : [decks[slot]]).filter(\.isOn)
    // All of them first: once one has stopped, the other has moved on.
    for deck in going { deck.last = position(deck) }
    for deck in going {
      deck.player.pause()
      deck.isOn = false
    }
    if !decks.contains(where: \.isOn) { engine.pause() }
    onEvent?(.status(slot, finished: false))
  }

  /// Moves within a deck's track. The caller has ended any mix first.
  func seek(_ slot: Int, to seconds: Double) {
    let deck = decks[slot]
    guard deck.file != nil else { return }
    let wasOn = deck.isOn
    stop(deck)
    // A little short of the end at most: with nothing left to play, it would never be said to have ended.
    put(deck, at: min(seconds, max(0, deck.duration - 0.05)))
    if wasOn {
      // The system may have stopped it a moment ago, and not said so yet.
      if !engine.isRunning { try? engine.start() }
      start(deck)
    }
    onEvent?(.status(slot, finished: false))
  }

  func setLevel(_ slot: Int, _ level: Float) {
    decks[slot].level = level
    turn(decks[slot], decks[slot].channel)
  }

  /// Takes hold of a knob (its place in `Channel.knobs`) and puts it somewhere. It stays there until let go of, or until its deck gets another track.
  func hold(_ slot: Int, _ knob: Int, at value: Float) {
    guard Channel.knobs.indices.contains(knob), value.isFinite else { return }
    decks[slot].held[knob] = value
    turn(decks[slot], decks[slot].channel)
  }

  /// Gives a deck's knobs back to the mix.
  func letGo(_ slot: Int) {
    letGo(decks[slot])
    turn(decks[slot], decks[slot].channel)
  }

  private func letGo(_ deck: Deck) { deck.held = deck.held.map { _ in nil } }

  func position(_ slot: Int) -> Double { max(0, position(decks[slot])) }
  func duration(_ slot: Int) -> Double { decks[slot].duration }
  func speed(_ slot: Int) -> Double { decks[slot].speed }
  func channel(_ slot: Int) -> Channel { decks[slot].heard }
  /// Where the mix would have the knobs, and which of them are held.
  func planned(_ slot: Int) -> Channel { decks[slot].channel }
  func held(_ slot: Int) -> [Bool] { decks[slot].held.map { $0 != nil } }
  func isLoaded(_ slot: Int) -> Bool { decks[slot].file != nil }
  func isPlaying(_ slot: Int) -> Bool { decks[slot].isOn && engine.isRunning }
  var isPlaying: Bool { engine.isRunning && decks.contains(where: \.isOn) }
  /// Whether a deck is meant to be playing, though the system may have stopped the engine under it.
  func isOn(_ slot: Int) -> Bool { decks[slot].isOn }
  /// The last stop before the phone's own volume, for hearing what is played.
  var output: AudioUnit { limiter.audioUnit }
  var sampleRate: Double { limiter.outputFormat(forBus: 0).sampleRate }
  /// Whether both decks of a mix are running.
  var isMixing: Bool { script != nil && isStarted }
  /// Whether knobs or speeds are moving, or about to, and `tick` is wanted often.
  var isBusy: Bool {
    guard engine.isRunning else { return false }
    if decks.contains(where: { $0.easing != nil }) { return true }
    guard let script else { return false }
    return isStarted || position(script.out) > min(script.glide, script.enters - Mixer.runUp) - 2
  }

  /// Everything afresh after the system took the engine down: other headphones, or its audio services started over (`rebuilding`). What was on plays on from where it was.
  func restart(rebuilding: Bool = false) throws {
    let was = decks
    engine.stop()
    if rebuilding {
      engine = AVAudioEngine()
      sum = AVAudioMixerNode()
      limiter = Mixer.makeLimiter()
      decks = was.map { old in
        let deck = Deck()
        (deck.file, deck.lead, deck.last, deck.isOn, deck.level, deck.isFinished, deck.held) = (old.file, old.lead, old.last, old.isOn, old.level, old.isFinished, old.held)
        return deck
      }
      build()
    }
    for (deck, old) in zip(decks, was) {
      (deck.speed, deck.easing) = (old.speed, old.easing)
      turn(deck, old.channel)
    }
    let going = decks.filter(\.isOn)
    for deck in decks where deck.file != nil && !deck.isFinished { putBack(deck) }
    guard !going.isEmpty else { return }
    try engine.start()
    for deck in going { start(deck) }
  }

  /// Lets a deck go. With the engine stopped under it, it is only noted that it should be playing, for `restart` to see to: a player told to play then is an exception.
  private func start(_ deck: Deck) {
    let isRunning = engine.isRunning
    if isRunning { deck.player.play() }
    (deck.isOn, deck.isFresh) = (true, !isRunning)
  }

  /// Gives a deck its track again from where it was last heard, at the speed it had. In a mix the incoming one goes where the outgoing one has it.
  private func putBack(_ deck: Deck) {
    let (speed, easing) = (deck.speed, deck.easing)
    var place = deck.last
    if let script, isStarted, deck === decks[1 - script.out], !decks[script.out].isFinished { place = script.into(at: decks[script.out].last) }
    stop(deck)
    (deck.speed, deck.easing) = (speed, easing)
    put(deck, at: place)
  }

  /// Where what is heard of a deck's track is this moment: what its player has given out, less what the time-pitch unit still holds.
  private func position(_ deck: Deck) -> Double {
    guard deck.file != nil else { return 0 }
    guard engine.isRunning, let given = deck.given() else { return deck.last }
    var seconds = given.seconds
    // The count is as old as the last buffer.
    if given.at.isHostTimeValid {
      let since = AVAudioTime.seconds(forHostTime: mach_absolute_time()) - AVAudioTime.seconds(forHostTime: given.at.hostTime)
      if abs(since) < 0.2 { seconds += since * deck.speed }
    }
    return min(max(seconds - Mixer.held(at: deck.speed), deck.origin), deck.duration)
  }

  private func stop(_ deck: Deck) {
    deck.turn += 1
    deck.player.stop()
    // Left as it is, the unit keeps up to 80 ms more of the next thing played than of the first.
    deck.pitch.reset()
    deck.resetClock()
    (deck.isOn, deck.isFinished, deck.easing, deck.speed) = (false, false, nil, 1)
  }

  /// Gives a stopped player its track from `seconds` in. Below zero there is that much silence first.
  private func put(_ deck: Deck, at seconds: Double) {
    guard let file = deck.file, seconds.isFinite else { return }
    // From its start a track plays at once, whatever the server has before it: albums join with no gap.
    let place = seconds == 0 ? max(0, deck.lead) : seconds
    (deck.origin, deck.last) = (place, place)
    (deck.isFinished, deck.isFresh) = (false, true)
    let first = min(AVAudioFramePosition((max(0, place - deck.lead) * file.processingFormat.sampleRate).rounded()), file.length)
    let quiet = AVAudioFrameCount((max(0, deck.lead - place) * deck.rate).rounded())
    if quiet > 0, let silence = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: quiet) {
      silence.frameLength = silence.frameCapacity
      deck.player.scheduleBuffer(silence, completionHandler: nil)
    }
    let left = AVAudioFrameCount(file.length - first)
    guard left > 0 else { return }
    let turn = deck.turn
    deck.player.scheduleSegment(file, startingFrame: first, frameCount: left, at: nil, completionCallbackType: .dataPlayedBack) { [weak self, weak deck] _ in
      self?.ended?({ [weak self, weak deck] in
        guard let self, let deck, deck.turn == turn, let slot = self.decks.firstIndex(where: { $0 === deck }) else { return }
        self.finish(slot)
      })
    }
    deck.player.prepare(withFrameCount: 8192)
  }

  /// Runs what it is given on the queue. The engine says a track has ended on a thread of its own.
  var ended: ((@escaping () -> Void) -> Void)?

  private func finish(_ slot: Int) {
    let deck = decks[slot]
    deck.last = deck.duration
    (deck.isOn, deck.isFinished) = (false, true)
    deck.player.stop()
    // In a mix that is only what it was waiting for.
    if script?.out == slot, isStarted { return tick(0) }
    if !decks.contains(where: \.isOn) { engine.pause() }
    onEvent?(.status(slot, finished: true))
  }

  private func turn(_ deck: Deck, _ channel: Channel) {
    deck.channel = channel
    let channel = deck.heard
    deck.fader.outputVolume = channel.fader * deck.level
    let bands = deck.eq.bands
    bands[0].gain = channel.low
    bands[1].gain = channel.mid
    bands[2].gain = channel.high
    // Even steps of the knob are even steps in pitch.
    bands[3].bypass = channel.filter >= 0
    if channel.filter < 0 { bands[3].frequency = 20000 * pow(Mixer.lowPassFloor / 20000, -channel.filter) }
    bands[4].bypass = channel.filter <= 0
    if channel.filter > 0 { bands[4].frequency = 20 * pow(Mixer.highPassCeiling / 20, channel.filter) }
  }

  // MARK: The mix

  /// Takes a mix to make once the outgoing track gets there. The next track is on the other deck by now.
  func arm(_ script: Script) {
    disarm(gently: false)
    self.script = script
  }

  /**
   Ends the mix where it is. Before the swap the outgoing track plays on, and
   the next one is put back at its start; after it, the next one plays on.
   `gently`: what can be heard fades out instead of stopping.
   */
  func disarm(gently: Bool) {
    guard let script else { return }
    let (out, into) = (decks[script.out], decks[1 - script.out])
    if gently, isStarted, engine.isRunning {
      if isSwapped || isDropped { return }
      (isDropped, since, faded) = (true, 0, into.heard)
      letGo(into)
      return turn(out, .flat)
    }
    if isSwapped { return complete(made: true) }
    if isStarted {
      stop(into)
      put(into, at: 0)
    }
    turn(into, .flat)
    turn(out, .flat)
    if gently { ease(out, over: script.outEase) } else { out.speed = 1 }
    clear()
  }

  /// The next track takes over now, wherever the mix is. If it already has, what is left of the last one goes.
  func hurry() {
    guard let script, isStarted, !isHurried else { return }
    (isHurried, since, faded) = (true, 0, decks[script.out].heard)
    letGo(decks[script.out])
    turn(decks[1 - script.out], .flat)
    if !isSwapped { swap() }
  }

  private func clear() {
    script = nil
    glideFrom = nil
    (isStarted, isSwapped, isHurried, isDropped, since) = (false, false, false, false, 0)
  }

  private func swap() {
    isSwapped = true
    onEvent?(.swapped)
  }

  /// The mix is over, and one track plays on. It goes back to its own speed.
  private func complete(made: Bool) {
    guard let script else { return }
    let (out, into) = (decks[script.out], decks[1 - script.out])
    let (stays, goes) = made ? (into, out) : (out, into)
    stop(goes)
    put(goes, at: 0)
    letGo(goes)
    turn(goes, .flat)
    turn(stays, .flat)
    ease(stays, over: made ? script.intoEase : script.outEase)
    clear()
    onEvent?(.done(made: made))
  }

  private func ease(_ deck: Deck, over seconds: Double) {
    deck.easing = deck.speed == 1 ? nil : (position(deck), deck.speed, seconds)
  }

  /// Moves knobs and speeds to where they should be. Called often while `isBusy`, `passed` seconds after the last time.
  func tick(_ passed: Double) {
    guard engine.isRunning else { return }
    for deck in decks where deck.isOn { deck.last = position(deck) }
    for deck in decks {
      guard let easing = deck.easing else { continue }
      let share = min(1, max(0, (deck.last - easing.from) / easing.seconds))
      deck.speed = easing.speed + (1 - easing.speed) * share
      if share == 1 { deck.easing = nil }
    }
    guard let script else { return }
    let (out, into) = (decks[script.out], decks[1 - script.out])
    guard into.file != nil, out.isOn || out.isFinished else { return }

    if isHurried || isDropped {
      since += passed
      let left = Float(max(0, 1 - since / Mixer.fade))
      var going = faded
      going.fader *= left
      turn(isHurried ? out : into, going)
      if left == 0 { complete(made: isHurried) }
      return
    }

    // Once it has run out, the rest of the mix has nothing to wait for.
    let now = out.isFinished ? Double.infinity : out.last
    if !isStarted {
      if now >= script.glide {
        let began = glideFrom ?? (now, out.speed)
        glideFrom = began
        out.easing = nil
        let share = min(1, max(0, (now - began.time) / max(0.3, script.enters - Mixer.runUp - 0.2 - began.time)))
        out.speed = began.speed + (script.speed - began.speed) * share
      }
      guard now >= script.enters - Mixer.runUp * script.speed else { return }
      isStarted = true
      out.speed = script.speed
      stop(into)
      into.speed = script.rate * script.speed
      turn(into, script.knobs(script.intoKnobs, at: script.from))
      // The unit is slow to give anything out, so the player starts that much ahead.
      put(into, at: now.isFinite ? script.into(at: now) + Mixer.held(at: into.speed) : 0)
      start(into)
      onEvent?(.started)
    } else if now.isFinite {
      hold(script, out: out, into: into, unheard: now < script.enters)
    }
    turn(out, script.knobs(script.outKnobs, at: now))
    turn(into, script.knobs(script.intoKnobs, at: now))
    if !isSwapped, now >= script.swap { swap() }
    if now >= script.end { complete(made: true) }
  }

  /// Keeps the incoming track's beats on the outgoing one's by its speed: quickly while it can't be heard, and after that too little to notice.
  private func hold(_ script: Script, out: Deck, into: Deck, unheard: Bool) {
    let speed = script.rate * out.speed
    guard out.isSettled, into.isSettled else { return }
    let gap = script.into(at: position(out)) - position(into)
    // More than a flam apart is only ever after a restart, and is better over with.
    into.speed = speed * (1 + (unheard || abs(gap) > 0.03 ? max(-0.12, min(0.12, gap * 4)) : max(-0.004, min(0.004, gap))))
  }

  /// How much of a track `AVAudioUnitTimePitch` holds that hasn't been heard yet, in seconds of the track. Measured: it says 0 itself.
  private static func held(at speed: Double) -> Double { 0.094 + (speed - 1) * 0.04 }
}
