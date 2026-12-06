import "server-only";
import { spawn } from "node:child_process";
import path from "node:path";

import { env } from "~/env";

/**
 * Where ffmpeg is looked for when it isn't on the PATH. A server started from
 * a desktop app or a service manager on macOS gets a short PATH without
 * Homebrew's folder, so `ffmpeg` alone isn't found even though it is installed.
 */
const usualDirs = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/snap/bin"];

export type FfmpegInfo = { command: string; version: string };

// Kept across dev hot reloads. Only a find is kept: one that came up empty is tried again, so installing ffmpeg needs no restart.
const state = globalThis as unknown as { crateFfmpeg?: FfmpegInfo };

/** The first line of `-version` ("ffmpeg version 7.1 ..."), or null when the command doesn't start. */
function versionOf(command: string) {
  return new Promise<string | null>((resolve) => {
    const ffmpeg = spawn(command, ["-version"], { stdio: ["ignore", "pipe", "ignore"] });
    let said = "";
    ffmpeg.stdout.on("data", (chunk: Buffer) => (said += chunk.toString()));
    ffmpeg.on("error", () => resolve(null));
    ffmpeg.on("close", (code) => resolve(code === 0 ? (said.split("\n")[0]?.trim() ?? "ffmpeg") : null));
  });
}

/**
 * The ffmpeg to run: FFMPEG_PATH when it is set, otherwise the one on the
 * PATH, otherwise one in a usual install folder. Null when there is none,
 * which turns off conversions and track analysis.
 */
export async function findFfmpeg(): Promise<FfmpegInfo | null> {
  if (state.crateFfmpeg) return state.crateFfmpeg;
  const candidates = env.FFMPEG_PATH ? [env.FFMPEG_PATH] : ["ffmpeg", ...usualDirs.map((dir) => path.join(dir, "ffmpeg"))];
  for (const command of candidates) {
    const version = await versionOf(command);
    if (version) return (state.crateFfmpeg = { command, version });
  }
  return null;
}

/** Thrown when there is no ffmpeg to run. Its message is meant for an admin. */
export class FfmpegMissingError extends Error {
  constructor() {
    super(`ffmpeg isn't installed on the server${env.FFMPEG_PATH ? ` at ${env.FFMPEG_PATH}` : ""}. Install it, or set FFMPEG_PATH to where it is.`);
  }
}

/** The ffmpeg command to spawn. Throws `FfmpegMissingError` when there is none. */
export async function ffmpegCommand() {
  const found = await findFfmpeg();
  if (!found) throw new FfmpegMissingError();
  return found.command;
}
