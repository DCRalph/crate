import { useEffect } from "react";
import { useIsFocused } from "expo-router";
import { create } from "zustand";

import { rowLetters, tileCode, useNumbered, useSelection, type RowLetter } from "~/components/player/selection";

export { rowLetters, tileCode, useSelection, type RowLetter };

/** What a selection is called, as the panel that shows one being typed has it. */
type Selectable = { title: string; by: string };
const useNames = create<Partial<Record<RowLetter | "", (index: number) => Selectable | undefined>>>()(() => ({}));

/**
 * Lets a connected keyboard pick from a list, as on the website: `B3` and
 * Enter where the page letters its rows, or a row's number on a page with one
 * list. Only while the page is the one in front, as those behind it stay.
 */
export function useSelectable<T>(items: readonly T[], nameOf: (item: T) => Selectable, onChoose: (index: number) => void, letter: RowLetter | "" = "") {
  const inFront = useIsFocused();
  useNumbered(items.length, onChoose, inFront, letter);
  useEffect(() => {
    if (!inFront) return;
    const names = (index: number) => {
      const item = items[index];
      return item && nameOf(item);
    };
    useNames.setState({ [letter]: names });
    return () => useNames.setState((state) => (state[letter] === names ? { [letter]: undefined } : state));
  });
}

/** What has been typed so far, and what on the page that is. */
export function useTyped() {
  const typed = useSelection((state) => state.typed);
  const names = useNames();
  const match = /^([A-Z]?)(\d+)$/.exec(typed);
  return { typed, found: match ? names[match[1] as RowLetter | ""]?.(Number(match[2]) - 1) : undefined };
}
