import { useEffect, useEffectEvent } from "react";
import { AppState } from "react-native";

/** Calls `act` every `ms` while the app is in front and `on`, and once whenever `on` or `about` changes. What is drawn on a locked phone is wasted. */
export function useWhileOpen(act: () => void, ms: number, on: boolean, about?: unknown) {
  const onTurn = useEffectEvent(act);
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const set = (state: string) => {
      clearInterval(timer);
      timer = undefined;
      if (state !== "active") return;
      onTurn();
      if (on) timer = setInterval(() => onTurn(), ms);
    };
    set(AppState.currentState);
    const listener = AppState.addEventListener("change", set);
    return () => {
      clearInterval(timer);
      listener.remove();
    };
  }, [ms, on, about]);
}
