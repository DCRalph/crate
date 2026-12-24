import { expect, test } from "bun:test";

import { clientInfo, conversionFromParams, decideForClient } from "./client-decision";

const heard = { sampleRate: 44_100, channels: 2, bits: 16, cutoff: null };
const flac = { suffix: "flac", bitRate: 900, heard };
const mp3 = { suffix: "mp3", bitRate: 320, heard: { ...heard, bits: 32 } };
const alac = { suffix: "m4a", bitRate: 450, heard };
const aac = { suffix: "m4a", bitRate: 256, heard: { ...heard, bits: 32 } };

const plays = (container: string, codec: string) => ({ containers: [container], audioCodecs: [codec], protocols: ["http"] });
const takes = (container: string, audioCodec: string, more = {}) => ({ container, audioCodec, protocol: "http", ...more });
const client = (info: object) => clientInfo.parse({ name: "Test", platform: "Test", ...info });

const phone = client({
  directPlayProfiles: [plays("mp3", "mp3"), plays("mp4", "aac"), plays("flac", "flac")],
  transcodingProfiles: [takes("flac", "flac"), takes("ogg", "opus"), takes("mp3", "mp3")],
});

test("a file the client plays is sent as it is", () => {
  expect(decideForClient(flac, phone, null)).toMatchObject({ canDirectPlay: true, sourceStream: { container: "flac", codec: "flac", audioBitrate: 900_000, audioSamplerate: 44_100, audioBitdepth: 16 } });
  expect(decideForClient(aac, phone, null).canDirectPlay).toBe(true);
});

test("one it can't play is converted to the first of its formats that suits, with a reason for each profile", () => {
  const decided = decideForClient(alac, phone, null);
  expect(decided).toMatchObject({ canDirectPlay: false, canTranscode: true, transcodeParams: "flac", transcodeStream: { codec: "flac", audioBitdepth: 16 } });
  expect(decided.transcodeReason).toEqual(["ContainerNotSupported", "AudioCodecNotSupported", "ContainerNotSupported"]);
  // FLAC made from a lossy file is only bigger, so the next profile is used.
  expect(decideForClient({ suffix: "wma", bitRate: 192 }, phone, null)).toMatchObject({ transcodeParams: "opus-192", transcodeStream: { container: "ogg", codec: "opus", audioBitrate: 192_000 } });
});

test("the user's cap and the client's own limits both rule out a file, and lossless", () => {
  expect(decideForClient(flac, phone, 128)).toMatchObject({ canDirectPlay: false, transcodeParams: "opus-128" });
  expect(decideForClient(mp3, client({ ...phone, maxAudioBitrate: 192_000 }), null)).toMatchObject({ canDirectPlay: false, transcodeParams: "opus-192" });
  expect(decideForClient(alac, client({ ...phone, maxTranscodingAudioBitrate: 96_000 }), 128).transcodeParams).toBe("opus-96");
});

test("codec profiles limit what is played and made; a requirement that isn't one is ignored", () => {
  const limits = (required: boolean) => [{ type: "AudioCodec", name: "flac", limitations: [{ name: "audioSamplerate", comparison: "LessThanEqual", values: ["48000"], required }] }];
  const hires = { ...flac, heard: { ...heard, sampleRate: 96_000, bits: 24 } };
  expect(decideForClient(hires, client({ ...phone, codecProfiles: limits(true) }), null)).toMatchObject({
    canDirectPlay: false,
    transcodeReason: ["ContainerNotSupported", "ContainerNotSupported", "AudioSamplerateNotSupported"],
    // Not FLAC either: a conversion keeps the sample rate.
    transcodeParams: "opus-192",
    transcodeStream: { audioSamplerate: 48_000 },
  });
  expect(decideForClient(hires, client({ ...phone, codecProfiles: limits(false) }), null).canDirectPlay).toBe(true);
  const quiet = client({
    transcodingProfiles: [takes("mp3", "mp3")],
    codecProfiles: [{ type: "AudioCodec", name: "mp3", limitations: [{ name: "audioBitrate", comparison: "LessThanEqual", values: [160_000], required: true }] }],
  });
  expect(decideForClient(flac, quiet, null).transcodeParams).toBe("mp3-160");
});

test("AAC in the wrong kind of file is moved, not encoded again", () => {
  const raw = client({ transcodingProfiles: [takes("adts", "aac")] });
  const { transcodeParams } = decideForClient(aac, raw, null);
  expect(conversionFromParams(transcodeParams!, aac, null)).toEqual({ format: "aac", bitRate: 256, copy: true });
});

test("a client that plays nothing the server has or makes is told so", () => {
  const nothing = decideForClient(flac, client({ transcodingProfiles: [takes("ts", "aac", { protocol: "hls" }), takes("mp3", "mp3", { protocol: "hls" })] }), null);
  expect(nothing).toMatchObject({ canDirectPlay: false, canTranscode: false, transcodeParams: undefined });
  expect(nothing.errorReason).toBeTruthy();
});

test("parameters are held to the cap as it is now, and ones the server never gave out are refused", () => {
  expect(conversionFromParams("mp3-320", flac, null)).toEqual({ format: "mp3", bitRate: 320 });
  expect(conversionFromParams("mp3-320", flac, 128)).toEqual({ format: "mp3", bitRate: 128 });
  expect(conversionFromParams("flac", flac, null)).toEqual({ format: "flac", bitRate: null });
  expect(conversionFromParams("flac", flac, 128)).toEqual({ format: "mp3", bitRate: 128 });
  for (const odd of ["", "raw", "constructor", "mp3-", "mp3-320;x", "wav-320"]) expect(conversionFromParams(odd, flac, null)).toBeNull();
});
