import AVFoundation

/// Keeps the last moments of what an audio unit gives out, for a visualiser to draw. Off, it costs nothing.
final class Ear {
  private static let size = 1 << 15
  private let ring = UnsafeMutablePointer<Float>.allocate(capacity: Ear.size)
  /// Samples written since it began. Only the audio thread writes it.
  private var written = 0
  private var read = 0
  private var unit: AudioUnit?

  init() { ring.initialize(repeating: 0, count: Ear.size) }
  deinit {
    stop()
    ring.deallocate()
  }

  func start(on unit: AudioUnit) {
    guard self.unit != unit else { return }
    stop()
    self.unit = unit
    read = written
    AudioUnitAddRenderNotify(unit, Ear.heard, Unmanaged.passUnretained(self).toOpaque())
  }

  func stop() {
    guard let unit else { return }
    AudioUnitRemoveRenderNotify(unit, Ear.heard, Unmanaged.passUnretained(self).toOpaque())
    self.unit = nil
  }

  /// Both channels as one, for each buffer once it has been filled. On the audio thread, so it only copies.
  private static let heard: AURenderCallback = { context, flags, _, _, frames, buffers in
    guard flags.pointee.contains(.unitRenderAction_PostRender), let buffers else { return noErr }
    let ear = Unmanaged<Ear>.fromOpaque(context).takeUnretainedValue()
    let channels = UnsafeMutableAudioBufferListPointer(buffers)
    guard let left = channels.first?.mData?.assumingMemoryBound(to: Float.self) else { return noErr }
    let right = channels.count > 1 ? channels[1].mData?.assumingMemoryBound(to: Float.self) ?? left : left
    for i in 0..<Int(frames) { ear.ring[(ear.written + i) & (Ear.size - 1)] = (left[i] + right[i]) / 2 }
    ear.written += Int(frames)
    return noErr
  }

  /// What came since the last call, as 16-bit samples, at most the last tenth of a second or so.
  func fresh() -> Data {
    let until = written
    let from = max(read, until - 4800)
    read = until
    var samples = [Int16]()
    samples.reserveCapacity(until - from)
    for i in from..<max(from, until) { samples.append(Int16(max(-1, min(1, ring[i & (Ear.size - 1)])) * 32767)) }
    return samples.withUnsafeBytes { Data($0) }
  }
}
