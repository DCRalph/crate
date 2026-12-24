import type { LibrarySource } from "~/server/storage";
import { decodePlaylistFile } from "~/server/playlists/playlist-file";

/** A track's words. Synced ones have a `start` in milliseconds on every line, in order; `offset` is how many milliseconds sooner to show them. */
export type Lyrics = { synced: boolean; offset: number; lines: { start?: number; value: string }[] };

const stamp = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

/**
 * Reads lyrics as text: LRC when any line starts with a time ("[00:12.30]"),
 * plain lines otherwise. A line with several times is sung at each of them.
 * Null when there are no words.
 */
export function parseLyrics(text: string): Lyrics | null {
  const rows = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/).map((row) => row.trim());
  const timed = rows.flatMap((row) => {
    const stamps = /^(?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]\s*)+/.exec(row)?.[0];
    if (!stamps) return [];
    // What is left may time each word too ("<00:12.50>"), which isn't shown.
    const value = row.slice(stamps.length).replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, "").trim();
    return [...stamps.matchAll(stamp)].map(([, minutes, seconds, fraction]) => ({
      start: (Number(minutes) * 60 + Number(seconds)) * 1000 + Math.round(Number(`0.${fraction ?? 0}`) * 1000),
      value,
    }));
  });
  if (timed.some((line) => line.value)) {
    const offset = Number(/^\[offset:\s*([+-]?\d+)\s*\]/im.exec(text)?.[1] ?? 0);
    return { synced: true, offset, lines: timed.sort((a, b) => a.start - b.start) };
  }
  const plain = rows.join("\n").trim();
  return plain ? { synced: false, offset: 0, lines: plain.split("\n").map((value) => ({ value })) } : null;
}

/** A track's lyrics: the `.lrc` file beside it with the same name, else the ones in its tags, else null. Read from the library each time. */
export async function readLyrics(source: LibrarySource, file: { relPath: string; size: number; contentType: string }): Promise<Lyrics | null> {
  const sidecar = file.relPath.replace(/\.[^./]+$/, ".lrc");
  if (await source.fileExists(sidecar)) {
    const chunks: Buffer[] = await (await source.openReadStream(sidecar)).toArray();
    const found = parseLyrics(decodePlaylistFile(Buffer.concat(chunks)));
    if (found) return found;
  }
  const { common } = await source.parseMetadata(file.relPath, { size: file.size, mimeType: file.contentType }, { skipCovers: true });
  for (const tag of common.lyrics ?? []) {
    // 2 is milliseconds. The other unit, MPEG frames, says nothing without the file's frame length.
    if (tag.timeStampFormat === 2 && tag.syncText.length) {
      return { synced: true, offset: 0, lines: tag.syncText.map((line) => ({ start: line.timestamp ?? 0, value: line.text.trim() })) };
    }
    const found = parseLyrics(tag.text ?? tag.syncText.map((line) => line.text).join("\n"));
    if (found) return found;
  }
  return null;
}
