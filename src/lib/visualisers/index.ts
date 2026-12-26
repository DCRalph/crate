import type { Structure } from "~/lib/structure";
import type { Visualiser } from "./engine";
import { aurora } from "./scenes/aurora";
import { bloom } from "./scenes/bloom";
import { contour } from "./scenes/contour";
import { ember } from "./scenes/ember";
import { glass } from "./scenes/glass";
import { groove } from "./scenes/groove";
import { horizon } from "./scenes/horizon";
import { hyperspace } from "./scenes/hyperspace";
import { ink } from "./scenes/ink";
import { jukebox } from "./scenes/jukebox";
import { kaleidoscope } from "./scenes/kaleidoscope";
import { marble } from "./scenes/marble";
import { mercury } from "./scenes/mercury";
import { nebula } from "./scenes/nebula";
import { phrase } from "./scenes/phrase";
import { plasma } from "./scenes/plasma";
import { ribbons } from "./scenes/ribbons";
import { rig } from "./scenes/rig";
import { rings } from "./scenes/rings";
import { sand } from "./scenes/sand";
import { scope } from "./scenes/scope";
import { sleeve } from "./scenes/sleeve";
import { smoke } from "./scenes/smoke";
import { spectrum } from "./scenes/spectrum";
import { tunnel } from "./scenes/tunnel";

/** Every visualiser, in the order the picker lists them. */
export const visualisers = [ribbons, tunnel, nebula, hyperspace, kaleidoscope, plasma, bloom, horizon, contour, scope, spectrum, rings, phrase, groove, jukebox, mercury, ink, sleeve, rig, aurora, sand, glass, smoke, marble, ember];

/** A visualiser's dials at the values they start at. */
export const settings = (visualiser: Visualiser) => Object.fromEntries(Object.entries(visualiser.dials).map(([key, dial]) => [key, dial.value]));

/** What a track with no structure yet plays as: no beat and no sections, so a visualiser follows the sound alone. */
export const noStructure: Structure = { runs: { grid: "", sections: null }, bpm: 0, steady: false, confidence: 0, beats: [], bars: [], sections: null };

export { loadCover } from "./cover";
export { director, hearing, type Frame, type Visualiser } from "./engine";
export { withMix } from "./mixing";
export { perform } from "./stage";
export { timeline } from "./timeline";
