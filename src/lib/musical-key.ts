/**
 * Musical keys as DJs write them: Camelot codes, "1A" to "12B", where A is
 * minor and B is major and neighbours on the wheel mix. Every key Crate
 * stores is one of these; anything else (a tag of "F#m", an Open Key "1m")
 * is read into one here.
 */

export type Camelot = `${number}${"A" | "B"}`;

/** Pitch class names, C = 0, spelt the way Camelot charts usually spell them. */
const noteNames = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"] as const;
const noteIndex: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** The Camelot code of a key, from its tonic (C = 0) and whether it is minor. */
export function camelotOf(tonic: number, minor: boolean): Camelot {
  // The circle of fifths: each step round the wheel is a fifth (7 semitones), with C major at 8B and A minor at 8A.
  const major = minor ? mod12(tonic + 3) : mod12(tonic);
  return `${mod12(7 * major + 7) + 1}${minor ? "A" : "B"}`;
}

/** A Camelot code's tonic (C = 0) and mode. */
function partsOf(code: Camelot) {
  const number = Number(code.slice(0, -1));
  const minor = code.endsWith("A");
  const major = mod12(7 * (number - 8));
  return { number, minor, tonic: minor ? mod12(major + 9) : major };
}

/** Every Camelot code, round the wheel with each minor before its relative major. */
export const camelotKeys = Array.from({ length: 12 }, (_, i) => [`${i + 1}A`, `${i + 1}B`] as const).flat() satisfies Camelot[];

/** "A minor" for "8A". */
export function keyName(code: Camelot) {
  const { minor, tonic } = partsOf(code);
  return `${noteNames[tonic]} ${minor ? "minor" : "major"}`;
}

/**
 * The keys that mix with `code` without clashing: itself, one step either
 * way round the wheel, and its relative major or minor.
 */
export function compatibleKeys(code: Camelot): Camelot[] {
  const { number, minor } = partsOf(code);
  const letter = minor ? "A" : "B";
  const step = (by: number) => mod12(number - 1 + by) + 1;
  return [code, `${step(-1)}${letter}`, `${step(1)}${letter}`, `${number}${minor ? "B" : "A"}`];
}

/**
 * Reads a key as tags write it, into a Camelot code: "8A", "08A", Open Key's
 * "1m" and "1d", and note names such as "Am", "F#m", "Bbmin", "C major" or
 * "Ebm". Null for anything else, including "o" (no key) and empty tags.
 */
export function parseKey(text: string | null | undefined): Camelot | null {
  const value = text?.trim();
  if (!value) return null;
  const camelot = /^0?(1[0-2]|[1-9])\s*([AB])$/i.exec(value);
  if (camelot) return `${Number(camelot[1])}${camelot[2]!.toUpperCase() as "A" | "B"}`;
  const openKey = /^0?(1[0-2]|[1-9])\s*([md])$/i.exec(value);
  if (openKey) return `${mod12(Number(openKey[1]) + 6) + 1}${openKey[2]!.toLowerCase() === "m" ? "A" : "B"}`;
  const named = /^([A-G])\s*([#♯b♭]?)\s*(m|min|minor|maj|major)?$/i.exec(value);
  if (!named) return null;
  // A lone lower-case "b" straight after the letter is a flat, so "Bb" is B flat and "bm" is B minor.
  const letter = named[1]!.toUpperCase();
  const accidental = named[2] === "#" || named[2] === "♯" ? 1 : named[2] ? -1 : 0;
  const minor = /^m(in(or)?)?$/i.test(named[3] ?? "") && named[3] !== "M";
  return camelotOf(noteIndex[letter]! + accidental, minor);
}

/** A Camelot code written in a file's name, as DJ tools add it: "Pulse X (Clean) 6A 135". Null when there is none. */
export function keyInName(name: string): Camelot | null {
  const found = /(?:^|[\s_\-[(])(1[0-2]|0?[1-9])([AB])(?=$|[\s_\-\])])/.exec(name);
  return found ? `${Number(found[1])}${found[2] as "A" | "B"}` : null;
}

/**
 * Whether two tempos mix: within `within` of each other, counting half and
 * double time (87 against 174) as the same pulse.
 */
export function tempoMixes(a: number, b: number, within = 0.06) {
  return [b, b * 2, b / 2].some((other) => Math.abs(a / other - 1) <= within);
}

/** A tempo as DJs read it: whole when it is within a twentieth of one, otherwise to one decimal. */
export function formatBpm(bpm: number) {
  const whole = Math.round(bpm);
  return Math.abs(bpm - whole) < 0.05 ? String(whole) : bpm.toFixed(1);
}
