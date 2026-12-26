import { flat, headroom, type Channel } from "~/lib/automix/moves";

/** The two ends of the filter knob, in Hz: where a low-pass and a high-pass sit when it is turned all the way. */
const lowPassFloor = 120;
const highPassCeiling = 6000;
/** How quickly a knob gets to where it is put, in seconds: fast enough to be on the beat, slow enough not to click. */
const glide = 0.012;

/** What has the pitch shifter: Signalsmith Stretch 1.3.2 as its author publishes it (MIT), for the browser to load into its audio thread. */
const shifterUrl = "/signalsmith-stretch/stretch.js";
/**
 * What the shifter works in, in milliseconds. It holds the sound for the two
 * together, a tenth of a second. Longer blocks smear drums, shorter ones lose hold of the bass.
 */
const shifterBlocks = { blockMs: 80, intervalMs: 20, splitComputation: true };

/**
 * A node that puts an element's pitch back when its speed is changed, how long
 * it holds the sound, in seconds, and what sets it on an element. The element itself is let go sharp or
 * flat (`preservesPitch` off): browsers do that cleanly and on time, while
 * their own way of keeping the pitch drops the bass and clicks whenever a
 * track leaves or gets back to its own speed, and wanders off the beat.
 *
 * At a track's own speed this gives out exactly what it is given, so it stays
 * in for good and there is no switching it on to hear.
 */
async function pitchKeeper(context: AudioContext) {
  const node = new AudioWorkletNode(context, "signalsmith-stretch", { outputChannelCount: [2] });
  // Told as [what to call the answer, what to do, with what]. It gets to them once it has started up.
  const tell = (does: string, ...given: unknown[]) => node.port.postMessage([does, does, ...given]);
  const latency = await new Promise<number>((resolve, reject) => {
    node.onprocessorerror = () => reject(new Error("The pitch shifter didn't start"));
    node.port.onmessage = ({ data: [answers, value] }: MessageEvent<[string, number]>) => {
      if (answers === "latency") resolve(value);
    };
    tell("configure", shifterBlocks);
    tell("start");
    tell("latency");
  });
  const follow = (element: HTMLAudioElement) => {
    const correct = () => tell("schedule", { semitones: -12 * Math.log2(element.playbackRate), tonalityHz: 0 });
    element.preservesPitch = false;
    element.addEventListener("ratechange", correct);
    correct();
  };
  return { node, latency, follow };
}

/**
 * One channel strip: a three-band EQ, a filter knob and a fader, on the way
 * from a deck's sound to the master. Flat, it leaves the sound as it is:
 * a shelf at 0 dB, a low-pass at the top of the range and a high-pass at 0 Hz
 * all pass everything.
 */
function strip(context: AudioContext, sound: AudioNode, master: AudioNode) {
  const top = context.sampleRate / 2;
  const low = new BiquadFilterNode(context, { type: "lowshelf", frequency: 220 });
  const mid = new BiquadFilterNode(context, { type: "peaking", frequency: 1000, Q: 0.6 });
  const high = new BiquadFilterNode(context, { type: "highshelf", frequency: 3500 });
  const lowPass = new BiquadFilterNode(context, { type: "lowpass", frequency: top });
  const highPass = new BiquadFilterNode(context, { type: "highpass", frequency: 0 });
  const fader = new GainNode(context);
  [low, mid, high, lowPass, highPass, fader].reduce<AudioNode>((from, to) => from.connect(to), sound).connect(master);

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

/** The most that can reach the ceiling: twice full scale, more than two tracks with `headroom` ever add up to. */
const ceilingTop = 2;
/**
 * Rounds off the odd peak that goes past full scale all the same, and would
 * crackle. Below a level of 0.8 it changes nothing. It bends the peak itself,
 * where a compressor turns down everything around it and is heard to pump.
 */
const ceilingCurve = Float32Array.from({ length: 4097 }, (_, i) => {
  const level = (i / 2048 - 1) * ceilingTop;
  const over = Math.abs(level) - 0.8;
  return over <= 0 ? level : Math.sign(level) * (0.8 + 0.2 * Math.tanh(over / 0.2));
});

export type Mixer = {
  context: AudioContext;
  /** Puts a channel's knobs somewhere. One for each of the player's elements. */
  set: [(channel: Channel) => void, (channel: Channel) => void];
  /** Where the knobs of each were last put. */
  channels: [Channel, Channel];
  /** How long what an element plays takes to be heard, in seconds: its clock is this far ahead of the sound. */
  latency: number;
  /** Makes room for a second track (`headroom`), and keeps the two under full scale. For as long as Automix is on. */
  setAutomix: (on: boolean) => void;
  /** Hears both decks as they are mixed. */
  analyser: AnalyserNode;
  /** How far the current track is turned down, by the player's volume and to even it out, so the analyser can hear past it and the picture doesn't dim with it. */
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
  // Only served over https (or from this machine) does a page get worklets. Without one the browser keeps the pitch itself.
  const keepers = await Promise.resolve(context.audioWorklet?.addModule(shifterUrl))
    .then(() => Promise.all([pitchKeeper(context), pitchKeeper(context)]))
    .catch(() => null);
  const trim = new GainNode(context);
  const ceiling = new WaveShaperNode(context, { curve: ceilingCurve });
  const master = new GainNode(context);
  ceiling.connect(master).connect(context.destination);
  const tap = new GainNode(context);
  const analyser = new AnalyserNode(context, { fftSize: 4096, smoothingTimeConstant: 0.5 });
  master.connect(tap).connect(analyser);
  const channels: Mixer["channels"] = [flat, flat];
  const channel = (slot: 0 | 1) => {
    const source = context.createMediaElementSource(elements[slot]);
    keepers?.[slot].follow(elements[slot]);
    const turn = strip(context, keepers ? source.connect(keepers[slot].node) : source, trim);
    return (to: Channel) => {
      channels[slot] = to;
      turn(to);
    };
  };
  const set: Mixer["set"] = [channel(0), channel(1)];
  set.forEach((turn) => turn(flat));
  // One track alone needs no ceiling, and is left exactly as it is.
  const setAutomix = (on: boolean) => {
    trim.disconnect();
    trim.gain.value = on ? headroom / ceilingTop : 1;
    trim.connect(on ? ceiling : master);
  };
  setAutomix(false);
  return {
    context,
    set,
    channels,
    latency: keepers?.[0].latency ?? 0,
    setAutomix,
    analyser,
    setVolume: (volume) => {
      tap.gain.value = 1 / Math.max(0.05, volume);
    },
  };
}
