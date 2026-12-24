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
    // The most the kept conversions for the iOS app and Subsonic apps (DATA_DIR/transcodes) may take, in MB. The least recently used go first.
    TRANSCODE_CACHE_MB: z.coerce.number().int().positive().default(4096),
    // Where ffmpeg is, when it isn't on the PATH or in /opt/homebrew/bin, /usr/local/bin or /usr/bin.
    FFMPEG_PATH: z.string().min(1).optional(),
    // A folder holding the music model export: the beat grid model (grid.onnx and grid.json), and optionally the
    // section model (sections.onnx and model.json) beside it. Without it tempos come only from tags.
    GRID_MODEL_DIR: z.string().min(1).optional(),
    // "true" looks tracks up online after each scan (src/server/library/lookup.ts), sending their artist and title to
    // Deezer, and to Apple Music when it has a key. Off by default.
    LOOKUP_ONLINE: z.stringbool().default(false),
    // A MusicKit key from developer.apple.com: the team id, the key's id, and the whole .p8 file in base64
    // (`base64 -i AuthKey_XXXXXXXXXX.p8 | tr -d '\n'`). Without all three, lookups use Deezer alone.
    APPLE_MUSIC_TEAM_ID: z.string().min(1).optional(),
    APPLE_MUSIC_KEY_ID: z.string().min(1).optional(),
    APPLE_MUSIC_PRIVATE_KEY: z
      .string()
      .min(1)
      // Back to the file's text, then the key inside it as DER bytes, whatever line breaks or spaces it was saved with.
      .transform((encoded) => Buffer.from(Buffer.from(encoded.trim(), "base64").toString("utf8").replace(/-----[A-Z ]+-----|\s/g, ""), "base64"))
      .optional(),
    // Which Apple Music store's catalogue to search, as a two-letter country code.
    APPLE_MUSIC_STOREFRONT: z.string().length(2).default("us"),
    // Rescan every library on this interval. Unset means scans are started by hand.
    SCAN_INTERVAL_MINUTES: z.coerce.number().int().positive().optional(),
  })
  .parse(process.env);
