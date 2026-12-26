"use client";

import { useSyncExternalStore } from "react";

import { canMix } from "~/components/player/mixer";
import { capNote, formatOptions, normaliseOptions, qualityOptions, sentSummary, usePlayback } from "~/components/player/playback";
import { crossfades, usePlayer, type WebFormat } from "~/components/player/store";
import { FormSection, SettingRow } from "~/components/shell/form";
import { Page } from "~/components/shell/page";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "~/components/ui/select";

const everyFormat: ReadonlySet<WebFormat> = new Set(formatOptions.map((option) => option.value));
let playable: ReadonlySet<WebFormat> | undefined;

/** The convert-to formats this browser says it can play. Asked once, since the answer doesn't change. */
const playableFormats = () =>
  (playable ??= new Set(formatOptions.filter((option) => new Audio().canPlayType(option.type) !== "").map((option) => option.value)));

const never = () => () => {};

const automixOptions = [
  { value: true, label: "On" },
  { value: false, label: "Off" },
];

const crossfadeOptions = crossfades.map((seconds) => ({ value: seconds, label: seconds ? `${seconds} seconds` : "Off" }));

/**
 * The web player's audio settings: quality, the format tracks are converted
 * to, volume levelling, and how one track gives way to the next. They live in
 * the player store, so they are kept in this browser and a change is heard
 * straight away.
 */
export function PlaybackView() {
  const { cap, quality, format, track, sent } = usePlayback();
  const normalise = usePlayer((state) => state.normalise);
  const crossfade = usePlayer((state) => state.crossfade);
  const automix = usePlayer((state) => state.automix);
  const { setQuality, setFormat, setNormalise, setCrossfade, setAutomix } = usePlayer.getState();
  const mixable = useSyncExternalStore(never, canMix, () => true);
  // The server can't know the browser, so every format is offered until the page is running in one.
  const canPlay = useSyncExternalStore(never, playableFormats, () => everyFormat);
  const formats = formatOptions.map((option) =>
    canPlay.has(option.value) ? option : { ...option, hint: "This browser can't play it", disabled: true },
  );

  return (
    <Page maxWidth="max-w-2xl">
      <FormSection
        title="Web player"
        description="These settings are kept on this device, so each browser you listen in has its own. Music apps have theirs."
      >
        <SettingRow
          label="Quality"
          detail={
            <>
              Anything above this is converted down before it is sent, which uses less data. Original sends each file as it is.
              {cap !== null ? ` ${capNote(cap)}` : null}
            </>
          }
        >
          <Choice label="Quality" options={qualityOptions(cap)} value={quality} onChange={setQuality} />
        </SettingRow>
        <SettingRow
          label="Convert to"
          detail="What a track becomes when it is above your quality, or in a format this browser can't play. At Original, a file this browser can't play becomes FLAC instead, which loses nothing."
        >
          <Choice label="Convert to" options={formats} value={format} onChange={setFormat} />
        </SettingRow>
        <SettingRow
          label="Even out volume"
          detail="Turns louder tracks down so everything plays at a similar level. Per album keeps the quiet and loud tracks of an album as they are. A track is left alone until it has been analysed."
        >
          <Choice label="Even out volume" options={normaliseOptions} value={normalise} onChange={setNormalise} />
        </SettingRow>
        <SettingRow
          label="Automix"
          detail={
            mixable
              ? "Mixes each track into the next like a DJ: tempos matched, phrases lined up, basslines swapped with the EQ. Tracks too far apart in tempo are cut on the beat. Needs analysed tracks. An album played in order is left as it is."
              : "Mixes each track into the next like a DJ. Not on iPhone and iPad, where it would stop the music when the screen locks."
          }
        >
          <Choice label="Automix" options={mixable ? automixOptions : automixOptions.map((option) => ({ ...option, disabled: option.value }))} value={automix && mixable} onChange={setAutomix} />
        </SettingRow>
        <SettingRow
          label="Crossfade"
          detail="Fades each track into the next over this long, or with Automix on, those it can't mix. Off plays them back to back with no gap, which is what an album mixed as one piece wants."
        >
          <Choice label="Crossfade" options={crossfadeOptions} value={crossfade} onChange={setCrossfade} />
        </SettingRow>
        {track && sent ? <p className="text-muted-foreground pt-3 text-xs">Current track: {sentSummary(track, sent)}</p> : null}
      </FormSection>
    </Page>
  );
}

/**
 * A setting's choices as a dropdown. The dropdown deals in strings, so each
 * option goes in by its position and comes back out as its own typed value.
 * A hint shows in the list, beside the name, and not on the closed control.
 */
function Choice<T>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string; hint?: string; disabled?: boolean }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const chosen = options.findIndex((option) => option.value === value);
  return (
    <Select
      value={chosen === -1 ? "" : String(chosen)}
      onValueChange={(position) => {
        const option = options[Number(position)];
        if (option) onChange(option.value);
      }}
    >
      <SelectTrigger size="sm" aria-label={label} className="w-28">
        <SelectValue>{options[chosen]?.label}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end">
        {options.map((option, position) => (
          <SelectItem key={option.label} value={String(position)} disabled={option.disabled}>
            {option.label}
            {option.hint ? <span className="text-muted-foreground text-xs">{option.hint}</span> : null}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
