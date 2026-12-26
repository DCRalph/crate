import type { Scene, Visualiser } from "./engine";

/**
 * Puts a visualiser on a page, filling `box` whatever size that becomes.
 * `paint` draws the scene it is given, a frame at a time for as long as it
 * says there is another; `redraw` calls it again after that. `close` takes the
 * scene away.
 */
export function perform(box: HTMLElement, visualiser: Visualiser, paint: (scene: Scene<Record<string, number>>, dt: number) => boolean) {
  let redraw = () => {};

  // A canvas of its own for every scene: one keeps the kind of context it first gave, and has none left once its scene is put away.
  const open = () => {
    const canvas = document.createElement("canvas");
    canvas.style.cssText = "position: absolute; inset: 0; width: 100%; height: 100%";
    box.prepend(canvas);
    const scene = visualiser.create(canvas);
    let last = 0;
    let frame = 0;
    const next = () => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (paint(scene, dt)) frame = requestAnimationFrame(next);
    };
    const begin = () => {
      cancelAnimationFrame(frame);
      last = performance.now();
      next();
    };

    const observer = new ResizeObserver(() => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(box.clientWidth * ratio);
      canvas.height = Math.round(box.clientHeight * ratio);
      scene.resize(canvas.width, canvas.height);
      // Not before now: a scene has nothing to draw on until it has a size.
      redraw = begin;
      begin();
    });
    observer.observe(box);

    // The system can take the GPU back, as a phone does from an app left in the background. Given it again, the scene is made again.
    const watching = new AbortController();
    canvas.addEventListener("webglcontextlost", (event) => event.preventDefault(), watching);
    canvas.addEventListener(
      "webglcontextrestored",
      () => {
        close();
        close = open();
      },
      watching,
    );

    return () => {
      watching.abort();
      observer.disconnect();
      cancelAnimationFrame(frame);
      redraw = () => {};
      scene.dispose?.();
      canvas.remove();
    };
  };

  let close = open();
  return { redraw: () => redraw(), close: () => close() };
}
