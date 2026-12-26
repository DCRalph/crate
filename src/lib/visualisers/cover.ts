/** Loads a cover for scenes to show (`Frame.cover`), handed over once it is in, or null if there is none. Returns how to stop waiting. */
export function loadCover(src: string, done: (cover: HTMLImageElement | null) => void) {
  const image = new Image();
  image.onload = () => done(image);
  image.onerror = () => done(null);
  image.src = src;
  return () => {
    image.onload = image.onerror = null;
  };
}
