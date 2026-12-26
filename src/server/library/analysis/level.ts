// How loud a track is as people hear it, for playing tracks at one level:
// integrated loudness (EBU R128), which is what ReplayGain 2 is worked out
// from. ffmpeg measures it, on the whole track.

/** A track's integrated loudness in LUFS, null when it is silent or too short to have one, and its highest sample as a ratio of full scale. */
export type Level = { lufs: number | null; peak: number };

/** What ffmpeg's meter reads when nothing was loud enough to count. */
const silence = -70;

/**
 * ffmpeg arguments for one more output, which measures the track and writes
 * what it has so far to pipe `fd`, ten times a second of audio. A mono file
 * plays from both speakers, so it is measured as that. The colon in the pipe's
 * name is escaped twice, for the filter and for the graph it is in.
 */
export const levelOutput = (fd: number) => ["-map", "0:a:0", "-af", `ebur128=metadata=1:peak=sample:dualmono=true,ametadata=mode=print:file=pipe\\\\:${fd}`, "-f", "null", "-"];

/** Reads that pipe as it arrives. Each account is of the track so far, so only the end is kept. `level` is null when there was none. */
export function levelMeter() {
  let said = "";
  const lastOf = (name: RegExp) => [...said.matchAll(name)].map((match) => Number(match[1])).at(-1);
  return {
    add: (chunk: Uint8Array) => void (said = (said + Buffer.from(chunk).toString("latin1")).slice(-4000)),
    get level(): Level | null {
      const lufs = lastOf(/^lavfi\.r128\.I=(.+)$/gm);
      if (lufs === undefined) return null;
      // One line a channel.
      const peaks = said.slice(said.lastIndexOf("lavfi.r128.I=")).matchAll(/^lavfi\.r128\.sample_peaks_ch\d+=(.+)$/gm);
      return { lufs: lufs > silence ? lufs : null, peak: Math.max(0, ...[...peaks].map((match) => Number(match[1]))) };
    },
  };
}
