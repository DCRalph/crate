import { useMutation } from "@tanstack/react-query";
import { Heart } from "lucide-react-native";
import { Pressable } from "react-native";
import { create } from "zustand";

import { useTRPC, type Track } from "@/lib/api";
import { deck, lamp } from "@/lib/theme";

/** Likes changed on this device since the queue was made, which still carries what the server said then. */
const useLikedHere = create<Record<number, boolean>>()(() => ({}));

/** The heart: liked or not, kept on the server. It shows the change at once, and goes back if the server says no. */
export function Like({ track }: { track: Track }) {
  const trpc = useTRPC();
  const on = useLikedHere((state) => state[track.id]) ?? track.starred;
  const set = (id: number, starred: boolean) => useLikedHere.setState({ [id]: starred });
  const star = useMutation(trpc.library.star.mutationOptions({ onError: (_error, input) => set(input.id, !input.starred) }));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={on ? `Unlike ${track.title}` : `Like ${track.title}`}
      accessibilityState={{ selected: on }}
      hitSlop={10}
      onPress={() => {
        set(track.id, !on);
        star.mutate({ type: "track", id: track.id, starred: !on });
      }}
    >
      <Heart size={20} color={on ? lamp : deck.chrome2} fill={on ? lamp : "transparent"} />
    </Pressable>
  );
}
