import { useMutation } from "@tanstack/react-query";
import { Heart } from "lucide-react-native";
import { create } from "zustand";

import { useTRPC, type Track } from "@/lib/api";
import { useActiveServer } from "@/lib/servers";
import { deck, lamp } from "@/lib/theme";
import { Press } from "./press";

/** Likes changed on this device since the queue was made, which still carries what the server said then. By server and track, as two servers number theirs alike. */
const useLikedHere = create<Record<string, boolean>>()(() => ({}));

/** The heart: liked or not, kept on the server. It shows the change at once, and goes back if the server says no. */
export function Like({ track }: { track: Track }) {
  const trpc = useTRPC();
  const serverId = useActiveServer()?.id;
  const on = useLikedHere((state) => state[`${serverId}:${track.id}`]) ?? track.starred;
  const set = (id: number, starred: boolean) => useLikedHere.setState({ [`${serverId}:${id}`]: starred });
  const star = useMutation(trpc.library.star.mutationOptions({ onError: (_error, input) => set(input.id, !input.starred) }));
  return (
    <Press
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
    </Press>
  );
}
