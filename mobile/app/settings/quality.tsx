import { useLocalSearchParams, useRouter } from "expo-router";
import { Check } from "lucide-react-native";
import { Animated, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Screen } from "@/components/screen";
import { useHeaderSpace, useScrollHeader } from "@/components/screen-header";
import { Card, Note } from "@/components/ui";
import { device } from "@/lib/layout";
import { qualities, qualityDetail, qualityName, useSettings } from "@/lib/settings";
import { font, ink, ink2, space, usePalette } from "@/lib/theme";

/** The three qualities Settings chooses on this page, with the page's name and a line under the list. */
const pickers = {
  streamQuality: { title: "On Wi-Fi", note: "Original sends each file as it is. Lower qualities use less data and start sooner." },
  streamQualityMobile: { title: "On mobile data", note: "Lower qualities spare your data plan. Downloaded tracks never use it." },
  downloadQuality: { title: "Download quality", note: `Lower qualities take less room on this ${device}. Settings can download what is already here again to match.` },
} as const;
type Picked = keyof typeof pickers;
const isPicked = (key: unknown): key is Picked => typeof key === "string" && Object.hasOwn(pickers, key);

/**
 * One of the qualities in Settings, as a list to choose from: each level's
 * name, its bitrate and how much an hour of it is. Opened as
 * `/settings/quality?for=downloadQuality`. Choosing goes back.
 */
export default function QualityPicker() {
  const router = useRouter();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const top = useHeaderSpace();
  const { scrollY, scrollProps } = useScrollHeader();
  const params = useLocalSearchParams<{ for: string }>();
  const key: Picked = isPicked(params.for) ? params.for : "streamQuality";
  const value = useSettings((state) => state[key]);
  const change = useSettings((state) => state.change);
  const picker = pickers[key];

  return (
    <Screen scrollY={scrollY} title={picker.title} back ground="cabinet">
      <Animated.ScrollView {...scrollProps} contentContainerStyle={{ paddingTop: top, paddingHorizontal: space.lg, paddingBottom: insets.bottom + space.xl, gap: space.sm }}>
        <Card>
          <View accessibilityRole="radiogroup" accessibilityLabel={picker.title}>
            {qualities.map((quality, index) => {
              const chosen = quality === value;
              return (
                <Pressable
                  key={quality ?? "original"}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: chosen }}
                  accessibilityLabel={`${qualityName(quality)}, ${qualityDetail(quality)}`}
                  onPress={() => {
                    change({ [key]: quality });
                    router.back();
                  }}
                  style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingHorizontal: 14, borderTopWidth: index ? 1 : 0, borderTopColor: palette.stripLine, backgroundColor: pressed ? palette.strip2 : "transparent" })}
                >
                  <View style={{ flex: 1, gap: 1 }}>
                    <Text style={{ fontFamily: font.medium, fontSize: 15.5, color: ink }}>{qualityName(quality)}</Text>
                    <Text style={{ fontFamily: font.body, fontSize: 13, color: ink2 }}>{qualityDetail(quality)}</Text>
                  </View>
                  {chosen ? <Check size={19} color={ink} strokeWidth={2.6} /> : null}
                </Pressable>
              );
            })}
          </View>
        </Card>
        <Note>{picker.note}</Note>
      </Animated.ScrollView>
    </Screen>
  );
}
