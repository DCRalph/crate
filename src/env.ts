import "server-only";
import { z } from "zod";

// Server env, validated once at import. Anything missing fails loudly at boot.
export const env = z
  .object({
    DATABASE_URL: z.url(),
    // Signs sessions and encrypts app passwords at rest.
    BETTER_AUTH_SECRET: z.string().min(32),
    // Public origin of the server, e.g. https://music.example.com.
    BETTER_AUTH_URL: z.url(),
    // Other hosts people may sign in through, comma separated, e.g. "music.lan,nas.tailnet.ts.net".
    // Private network addresses and .local names are always allowed (src/lib/local-hosts.ts).
    ALLOWED_HOSTS: z
      .string()
      .default("")
      .transform((list) => list.split(",").map((host) => host.trim()).filter(Boolean)),
    // Cover art and converted audio caches. Safe to delete.
    DATA_DIR: z.string().min(1).default("./data"),
    // The most the kept conversions for the iOS app (DATA_DIR/transcodes) may take, in MB. The least recently used go first.
    TRANSCODE_CACHE_MB: z.coerce.number().int().positive().default(4096),
    // Where ffmpeg is, when it isn't on the PATH or in /opt/homebrew/bin, /usr/local/bin or /usr/bin.
    FFMPEG_PATH: z.string().min(1).optional(),
    // A folder holding the beat grid model (grid.onnx and grid.json). Without it tempos come only from tags.
    GRID_MODEL_DIR: z.string().min(1).optional(),
    // Rescan every library on this interval. Unset means scans are started by hand.
    SCAN_INTERVAL_MINUTES: z.coerce.number().int().positive().optional(),
  })
  .parse(process.env);
