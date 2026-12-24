/**
 * Runs a place in a track on between the times the app says where it is. Those
 * arrive a few milliseconds early or late, so they are leaned towards rather
 * than jumped to, unless they are far off: a seek, or another track.
 */
export function runningPlace() {
  let place = 0;
  let speed = 0;
  let last = performance.now();
  const now = () => {
    const time = performance.now();
    place += ((time - last) / 1000) * speed;
    last = time;
    return place;
  };
  return {
    now,
    told(at: number, atSpeed: number) {
      const off = at - now();
      place += Math.abs(off) > 0.12 || !atSpeed ? off : off * 0.15;
      speed = atSpeed;
    },
  };
}
