import { flat, type Channel } from "~/lib/automix/moves";

/** The two ends of the filter knob, in Hz: where a low-pass and a high-pass sit when it is turned all the way. */
const lowPassFloor = 120;
const highPassCeiling = 6000;
/** How quickly a knob gets to where it is put, in seconds: fast enough to be on the beat, slow enough not to click. */
const glide = 0.012;

/**
 * One channel strip: a three-band EQ, a filter knob and a fader, on the way
 * from an `<audio>` element to the master. Flat, it leaves the sound as it is:
 * a shelf at 0 dB, a low-pass at the top of the range and a high-pass at 0 Hz
 * all pass everything.
 */
function strip(context: AudioContext, element: HTMLAudioElement, master: AudioNode) {
  const top = context.sampleRate / 2;
  const low = new BiquadFilterNode(context, { type: "lowshelf", frequency: 220 });
  const mid = new BiquadFilterNode(context, { type: "peaking", frequency: 1000, Q: 0.6 });
  const high = new BiquadFilterNode(context, { type: "highshelf", frequency: 3500 });
  const lowPass = new BiquadFilterNode(context, { type: "lowpass", frequency: top });
  const highPass = new BiquadFilterNode(context, { type: "highpass", frequency: 0 });
  const fader = new GainNode(context);
  [low, mid, high, lowPass, highPass, fader].reduce<AudioNode>((from, to) => from.connect(to), context.createMediaElementSource(element)).connect(master);

  return (channel: Channel) => {
    const turn = (param: AudioParam, value: number) => param.setTargetAtTime(value, context.currentTime, glide);
    turn(fader.gain, channel.fader);
    turn(low.gain, channel.low);
    turn(mid.gain, channel.mid);
    turn(high.gain, channel.high);
    // Even steps of the knob are even steps in pitch.
    turn(lowPass.frequency, channel.filter < 0 ? top * (lowPassFloor / top) ** -channel.filter : top);
    turn(highPass.frequency, channel.filter > 0 ? 20 * (highPassCeiling / 20) ** channel.filter : 0);
  };
}

export type Mixer = {
  context: AudioContext;
  /** Puts a channel's knobs somewhere. One for each of the player's elements. */
  set: [(channel: Channel) => void, (channel: Channel) => void];
  /** Where the knobs of each were last put. */
  channels: [Channel, Channel];
  /** Hears both decks as they are mixed. */
  analyser: AnalyserNode;
  /** The player's volume, so the analyser can hear past it and the picture doesn't dim with it. */
  setVolume: (volume: number) => void;
};

/**
 * iPhones and iPads stop Web Audio when the screen locks or the page goes to
 * the background, and with it any element routed through it. There the
 * player has no mixer, so it keeps playing as the system expects.
 */
const audioStopsInBackground = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** Whether this browser can have a mixer at all. */
export const canMix = () => typeof AudioContext !== "undefined" && !audioStopsInBackground();

/**
 * Routes the player's two elements through a mixer, for Automix to work and
 * visualisers to hear. An element routed into Web Audio can't be taken back
 * out, so this is done once. It must follow a click or key: null where the
 * browser won't start audio yet, or `canMix` is false.
 */
export async function openMixer(elements: [HTMLAudioElement, HTMLAudioElement]): Promise<Mixer | null> {
  if (!canMix()) return null;
  const context = new AudioContext();
  // Routed through a context that isn't running, the elements would go silent.
  await context.resume().catch(() => undefined);
  if (context.state !== "running") {
    void context.close();
    return null;
  }
  // Nothing one track can reach sets this limiter off. Two at once can go past full scale, and would crackle.
  const master = new DynamicsCompressorNode(context, { threshold: 0, knee: 0, ratio: 20, attack: 0.001, release: 0.1 });
  master.connect(context.destination);
  const tap = new GainNode(context);
  const analyser = new AnalyserNode(context, { fftSize: 4096, smoothingTimeConstant: 0.5 });
  master.connect(tap).connect(analyser);
  const channels: Mixer["channels"] = [flat, flat];
  const channel = (slot: 0 | 1) => {
    const turn = strip(context, elements[slot], master);
    return (to: Channel) => {
      channels[slot] = to;
      turn(to);
    };
  };
  const set: Mixer["set"] = [channel(0), channel(1)];
  set.forEach((turn) => turn(flat));
  return {
    context,
    set,
    channels,
    analyser,
    setVolume: (volume) => {
      tap.gain.value = 1 / Math.max(0.05, volume);
    },
  };
}
