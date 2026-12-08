import { bloom } from "./scenes/bloom";
import { contour } from "./scenes/contour";
import { horizon } from "./scenes/horizon";
import { hyperspace } from "./scenes/hyperspace";
import { kaleidoscope } from "./scenes/kaleidoscope";
import { nebula } from "./scenes/nebula";
import { phrase } from "./scenes/phrase";
import { plasma } from "./scenes/plasma";
import { ribbons } from "./scenes/ribbons";
import { rings } from "./scenes/rings";
import { scope } from "./scenes/scope";
import { spectrum } from "./scenes/spectrum";
import { tunnel } from "./scenes/tunnel";

/** Every visualiser, in the order the picker lists them. */
export const visualisers = [ribbons, tunnel, nebula, hyperspace, kaleidoscope, plasma, bloom, horizon, contour, scope, spectrum, rings, phrase];

export { director, type Frame, type Visualiser } from "./engine";
