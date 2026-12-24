/** How long a place said again and again is taken for old news, in milliseconds. */
const staleMs = 1500;

/**
 * Runs a place in a track on between the times the app says where it is. Those
 * arrive a few milliseconds early or late, so they are leaned towards rather
 * than jumped to, unless they are far off: a seek, or another track. The same
 * place said twice is one the app has no news of (just after a seek, or of a
 * linked device), and is run on from as before for a while.
 */
export function runningPlace() {
  let place = 0;
  let speed = 0;
  let last = performance.now();
  let said = { at: NaN, since: 0 };
  const now = () => {
    const time = performance.now();
    place += ((time - last) / 1000) * speed;
    last = time;
    return place;
  };
  return {
    now,
    told(at: number, atSpeed: number) {
      const time = performance.now();
      if (at !== said.at) said = { at, since: time };
      else if (atSpeed === speed && time - said.since < staleMs) return;
      const off = at - now();
      place += Math.abs(off) > 0.12 || !atSpeed ? off : off * 0.15;
      speed = atSpeed;
    },
  };
}
