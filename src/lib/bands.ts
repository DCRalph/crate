// A track's waveform in three bands, as the server measures it and Mix draws it.

/** Bass, mids and highs, on one scale: how tall each is drawn, 0 to 255, evenly along the track. */
export type Bands = readonly [low: Uint8Array, mid: Uint8Array, high: Uint8Array];

/** The power loudness is raised to for its height, so that the quiet parts can be seen. Half as loud is then `0.5 ** lift` as tall. */
export const lift = 0.8;

/** Reads `library.waveformBands`'s answer: base64 of all of the bass, then the mids, then the highs. */
export function readBands(sent: string): Bands {
  const bytes = Uint8Array.from(atob(sent), (char) => char.charCodeAt(0));
  const each = Math.floor(bytes.length / 3);
  return [bytes.subarray(0, each), bytes.subarray(each, 2 * each), bytes.subarray(2 * each, 3 * each)];
}
