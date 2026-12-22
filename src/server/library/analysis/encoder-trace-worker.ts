// A thread that runs `findTraces` for `encoderTraces`: about a second of arithmetic that would hold up every request.
// The audio comes as a message, since the bundler keeps `workerData` for itself.
import { parentPort } from "node:worker_threads";

import { findTraces, type Kept } from "./encoder-trace";

parentPort?.once("message", (kept: Kept[]) => parentPort?.postMessage(findTraces(kept)));
