import { create } from "zustand";

/** Something done that shows nowhere else on the screen, said for a moment above the console: "Added to Kitchen". */
export const useNotice = create<{ notice: { title: string; by: string } | null }>()(() => ({ notice: null }));

let gone: ReturnType<typeof setTimeout> | undefined;
export function say(title: string, by: string) {
  clearTimeout(gone);
  useNotice.setState({ notice: { title, by } });
  gone = setTimeout(() => useNotice.setState({ notice: null }), 2600);
}
