import AudioToolbox
import Foundation

/// The decoder's own delay, in samples, which the system always leaves out of an MP3.
private let decoderDelay = 529
/// The makers whose word on an encoder's delay ffmpeg goes by. Then it leaves out that and the decoder's, and otherwise nothing.
private let trusted = ["LAME", "Lavf", "Lavc"]

/**
 How much later the server has everything in a file than the system does, in
 seconds. An MP3 begins with a moment of nothing, and the two don't always leave
 the same of it out: for about a third of them they are 12 or 25 ms apart. The
 server finds the beats, so in a mix that would be heard as every drum twice.
 0 for anything but an MP3: those they agree on.
 */
func lead(of url: URL) -> Double {
  var opened: AudioFileID?
  guard AudioFileOpenURL(url as CFURL, .readPermission, 0, &opened) == noErr, let file = opened else { return 0 }
  defer { AudioFileClose(file) }
  func read<T: BitwiseCopyable>(_ property: AudioFilePropertyID, _ value: T) -> T? {
    var (value, size) = (value, UInt32(MemoryLayout<T>.size))
    return AudioFileGetProperty(file, property, &size, &value) == noErr ? value : nil
  }
  guard read(kAudioFilePropertyFileFormat, AudioFileTypeID(0)) == kAudioFileMP3Type,
        let rate = read(kAudioFilePropertyDataFormat, AudioStreamBasicDescription())?.mSampleRate, rate > 0,
        let start = read(kAudioFilePropertyDataOffset, Int64(0)) else { return 0 }
  let here = Int(read(kAudioFilePropertyPacketTableInfo, AudioFilePacketTableInfo())?.mPrimingFrames ?? 0) + decoderDelay
  return Double(here - leftOutByServer(url, near: start)) / rate
}

/// What ffmpeg leaves out of an MP3's start, in samples, by the tag an encoder puts in the first frame. `near` is where the audio starts, that frame counted or not.
private func leftOutByServer(_ url: URL, near start: Int64) -> Int {
  let longestFrame: Int64 = 1441
  let from = max(0, start - longestFrame)
  guard let handle = try? FileHandle(forReadingFrom: url), (try? handle.seek(toOffset: UInt64(from))) != nil, let read = try? handle.read(upToCount: Int(start - from) + 256) else { return 0 }
  try? handle.close()
  let bytes = [UInt8](read)
  // The last, as the file's own tags can be before it, with anything in them.
  guard let tag = bytes.indices.dropLast(8).last(where: { ["Xing", "Info"].contains(String(decoding: bytes[$0..<$0 + 4], as: UTF8.self)) }) else { return 0 }
  // Four optional tables, by the lowest bits of its flags, and then who made it.
  let tables = zip([1, 2, 4, 8], [4, 4, 100, 4]).reduce(0) { $0 + (Int(bytes[tag + 7]) & $1.0 == 0 ? 0 : $1.1) }
  let maker = tag + 8 + tables
  guard bytes.count > maker + 23, trusted.contains(String(decoding: bytes[maker..<maker + 4], as: UTF8.self)) else { return 0 }
  // The delay is the first 12 of the 24 bits that hold it and the padding.
  return Int(bytes[maker + 21]) << 4 + Int(bytes[maker + 22]) >> 4 + decoderDelay
}
