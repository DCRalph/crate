import { webTrackResponse } from "~/server/media/web";

/**
 * Audio for the web player. Signed in by session cookie, so no credentials appear in the URL.
 * With no parameters the file is sent as it is. `?q=192&f=opus` asks for a conversion (kbps,
 * and aac or opus; `?f=flac`, with no kbps, converts losslessly), which the player does when the
 * file is over its quality or the browser can't play it, and `at=83` for it to carry on that many seconds in (`start=83` for a new play
 * from there). See `webStreamUrl`.
 */
async function handle(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return webTrackResponse(request, (await ctx.params).id, "stream");
}

export { handle as GET, handle as HEAD };
