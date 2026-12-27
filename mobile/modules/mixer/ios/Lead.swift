import AudioToolbox
import Foundation

/// The decoder's own delay, in samples, which the system always leaves out of an MP3.
private let decoderDelay = 529
/// The makers whose word on an encoder's delay ffmpeg goes by. Then it leaves out that and the decoder's, and otherwise nothing.
private let trusted = ["LAME", "Lavf", "Lavc"]
/// How many bytes what the maker writes takes, to the end of the tag.
private let makersLength = 36
/// The bits of a frame's header that ffmpeg wants to find the same in the next one's.
private let sameKind: [UInt8] = [0xff, 0xfe, 0x0c, 0xcf]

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
        let format = read(kAudioFilePropertyDataFormat, AudioStreamBasicDescription()), format.mSampleRate > 0 else { return 0 }
  let here = Int(read(kAudioFilePropertyPacketTableInfo, AudioFilePacketTableInfo())?.mPrimingFrames ?? 0) + decoderDelay
  return Double(here - leftOutByServer(url, frame: Int(format.mFramesPerPacket))) / format.mSampleRate
}

/// What ffmpeg leaves out of an MP3's start, in samples, by the tag an encoder puts in the first frame. Below zero when it plays that frame, `frame` samples of nothing that the system leaves out.
private func leftOutByServer(_ url: URL, frame: Int) -> Int {
  guard let handle = try? FileHandle(forReadingFrom: url) else { return 0 }
  defer { try? handle.close() }
  guard (try? handle.seek(toOffset: endOfTags(handle))) != nil, let read = try? handle.read(upToCount: 2048) else { return 0 }
  let bytes = [UInt8](read)
  guard let tag = bytes.indices.dropLast(8).first(where: { ["Xing", "Info"].contains(String(decoding: bytes[$0..<$0 + 4], as: UTF8.self)) }) else { return 0 }
  // Four optional tables, by the lowest bits of its flags, and then who made it.
  let tables = zip([1, 2, 4, 8], [4, 4, 100, 4]).reduce(0) { $0 + (Int(bytes[tag + 7]) & $1.0 == 0 ? 0 : $1.1) }
  let maker = tag + 8 + tables
  // It is only looked for right after the file's own tags, and some files have stray bytes there. The frame it is in is then played if the next has a header like it, and skipped if not.
  let frames = bytes.indices.dropLast(3).filter { bytes[$0] == 0xff && bytes[$0 + 1] & 0xe0 == 0xe0 }
  if let first = frames.first, first > 0 {
    let kind = { (at: Int) in zip(bytes[at..<at + 4], sameKind).map { $0 & $1 } }
    return frames.first { $0 >= maker + makersLength }.map { kind($0) == kind(first) } == true ? -frame : 0
  }
  guard bytes.count > maker + 23, trusted.contains(String(decoding: bytes[maker..<maker + 4], as: UTF8.self)) else { return 0 }
  // The delay is the first 12 of the 24 bits that hold it and the padding.
  return Int(bytes[maker + 21]) << 4 + Int(bytes[maker + 22]) >> 4 + decoderDelay
}

/// Where the ID3 tags at the front of a file end, by the length each gives itself.
private func endOfTags(_ handle: FileHandle) -> UInt64 {
  var end: UInt64 = 0
  while (try? handle.seek(toOffset: end)) != nil, let read = try? handle.read(upToCount: 10), read.count == 10, read.starts(with: Array("ID3".utf8)) {
    let head = [UInt8](read)
    // Seven bits to a byte, not counting these ten bytes, or the ten that can close it.
    end += head[6...].reduce(0) { $0 << 7 | UInt64($1 & 0x7f) } + (head[5] & 0x10 == 0 ? 10 : 20)
  }
  return end
}
