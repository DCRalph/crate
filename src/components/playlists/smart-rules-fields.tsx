"use client";

import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { LibraryFolderPicker } from "~/components/admin/folder-rule-parts";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "~/components/ui/select";
import { Skeleton } from "~/components/ui/skeleton";
import { count } from "~/lib/format";
import { camelotKeys, keyName } from "~/lib/musical-key";
import { describeRules, smartLimit, smartRulesSchema, smartSorts, sortLabels, type SmartRules } from "~/lib/smart-rules";
import { cn } from "~/lib/utils";
import { useTRPC } from "~/trpc/react";

/** Rules that can be switched on and off, each with what it starts as when switched on. */
const starts = {
  bpm: {},
  key: { kind: "in", keys: [] },
  genres: [],
  year: {},
  addedWithinDays: 30,
  plays: { kind: "never" },
  liked: true,
  folder: { libraryId: 0, path: "" },
  formats: [],
} satisfies { [K in Exclude<keyof SmartRules, "sort" | "limit">]-?: NonNullable<SmartRules[K]> };
type Rule = keyof typeof starts;

const minors = camelotKeys.filter((code) => code.endsWith("A"));
const majors = camelotKeys.filter((code) => code.endsWith("B"));

/**
 * What a set of rules comes to while it is being built: whether it can be
 * saved (and if not, why), the line the playlist page will show, and how
 * many tracks it matches now, asked for once typing pauses and only while
 * `enabled`. `playlistId` names a saved playlist, whose rules match in its
 * owner's libraries.
 */
export function useSmartRulesCheck(rules: SmartRules, { playlistId, enabled = true }: { playlistId?: number; enabled?: boolean } = {}) {
  const trpc = useTRPC();
  const checked = smartRulesSchema.safeParse(rules);
  const [settled, setSettled] = useState(rules);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(rules), 300);
    return () => clearTimeout(timer);
  }, [rules]);
  const settledOk = smartRulesSchema.safeParse(settled);
  const matches = useQuery({
    ...trpc.playlists.smartMatches.queryOptions({ id: playlistId, rules: settledOk.success ? settledOk.data : rules }),
    enabled: enabled && settledOk.success,
    placeholderData: keepPreviousData,
  });
  return {
    error: checked.success ? null : (checked.error.issues[0]?.message ?? "These rules don't work."),
    summary: describeRules(rules),
    matches: matches.data,
  };
}

/**
 * Builds a smart playlist's rules: each one switched on with its box and set
 * beside it, all of them for a track to be in, then the order and how many.
 * `playlistId` names a saved playlist, whose choices are its owner's.
 */
export function SmartRulesFields({
  value,
  onChange,
  id,
  playlistId,
}: {
  value: SmartRules;
  onChange: (rules: SmartRules) => void;
  id: string;
  playlistId?: number;
}) {
  const trpc = useTRPC();
  const options = useQuery(trpc.playlists.smartOptions.queryOptions({ id: playlistId }));
  const set = (change: Partial<SmartRules>) => onChange({ ...value, ...change });
  const toggle = (rule: Rule, on: boolean) => {
    if (rule === "folder" && on) return set({ folder: { libraryId: options.data?.libraries[0]?.id ?? 0, path: "" } });
    set({ [rule]: on ? starts[rule] : undefined });
  };
  const row = (rule: Rule, label: string, controls: ReactNode) => (
    <RuleRow id={`${id}-${rule}`} label={label} on={value[rule] !== undefined} onToggle={(on) => toggle(rule, on)}>
      {controls}
    </RuleRow>
  );
  const { bpm, key, genres, year, plays, folder, formats } = value;
  // Switched on before the libraries had loaded, the folder rule takes the first one once they have.
  const libraryId = folder?.libraryId || options.data?.libraries[0]?.id;

  return (
    <div className="grid">
      {row(
        "bpm",
        "Tempo",
        bpm && (
          <Between unit="BPM" id={`${id}-bpm`} value={bpm} max={999} onChange={(next) => set({ bpm: next })} />
        ),
      )}
      {row(
        "key",
        "Key",
        key && (
          <div className="grid gap-2">
            <Select
              value={key.kind}
              onValueChange={(kind) =>
                set({
                  key:
                    kind === "mixesWith"
                      ? { kind: "mixesWith", key: (key.kind === "in" ? key.keys[0] : key.key) ?? "8A" }
                      : { kind: "in", keys: key.kind === "in" ? key.keys : [key.key] },
                })
              }
            >
              <SelectTrigger size="sm" aria-label="How keys match" className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="in">Is one of</SelectItem>
                <SelectItem value="mixesWith">Mixes with</SelectItem>
              </SelectContent>
            </Select>
            <div className="grid gap-1" role="group" aria-label="Keys">
              {[minors, majors].map((codes) => (
                <div key={codes[0]} className="grid grid-cols-6 gap-1 sm:grid-cols-12">
                  {codes.map((code) => {
                    const chosen = key.kind === "in" ? key.keys.includes(code) : key.key === code;
                    return (
                      <Toggle
                        key={code}
                        label={code}
                        title={keyName(code)}
                        chosen={chosen}
                        className="t-num px-0 text-[13px] tracking-normal"
                        onToggle={() => set({ key: key.kind === "mixesWith" ? { kind: "mixesWith", key: code } : { kind: "in", keys: flip(key.keys, code) } })}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        ),
      )}
      {row(
        "genres",
        "Genre",
        genres && (
          <Choices
            label="Genres"
            items={options.data?.genres}
            empty="No genres are tagged."
            chosen={genres}
            onToggle={(genre) => set({ genres: flip(genres, genre) })}
          />
        ),
      )}
      {row("year", "Year", year && <Between id={`${id}-year`} value={year} max={2999} onChange={(next) => set({ year: next })} />)}
      {row(
        "addedWithinDays",
        "Added",
        value.addedWithinDays !== undefined && (
          <Inline>
            in the last
            <NumberInput id={`${id}-added`} aria-label="Days" value={value.addedWithinDays} max={3650} onChange={(days) => days && set({ addedWithinDays: days })} />
            days
          </Inline>
        ),
      )}
      {row(
        "plays",
        "Plays",
        plays && (
          <Inline>
            <Select value={plays.kind} onValueChange={(kind) => set({ plays: kind === "never" ? { kind: "never" } : { kind: "notWithin", days: 90 } })}>
              <SelectTrigger size="sm" aria-label="Plays" className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="never">Never played</SelectItem>
                <SelectItem value="notWithin">Not played in the last</SelectItem>
              </SelectContent>
            </Select>
            {plays.kind === "notWithin" ? (
              <>
                <NumberInput id={`${id}-plays`} aria-label="Days" value={plays.days} max={3650} onChange={(days) => days && set({ plays: { kind: "notWithin", days } })} />
                days
              </>
            ) : null}
          </Inline>
        ),
      )}
      {row("liked", "Liked", value.liked && <p className="text-sm">Only tracks you liked</p>)}
      {row(
        "folder",
        "Folder",
        folder && (
          <div className="grid gap-2">
            {(options.data?.libraries.length ?? 0) > 1 ? (
              <Select value={String(folder.libraryId)} onValueChange={(libraryId) => set({ folder: { libraryId: Number(libraryId), path: "" } })}>
                <SelectTrigger size="sm" aria-label="Library" className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {options.data?.libraries.map((library) => (
                    <SelectItem key={library.id} value={String(library.id)}>
                      {library.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            {libraryId ? (
              <LibraryFolderPicker libraryId={libraryId} value={folder.path} withRoot={false} onChange={(path) => set({ folder: { libraryId, path } })} />
            ) : (
              <Skeleton className="h-40" />
            )}
          </div>
        ),
      )}
      {row(
        "formats",
        "Format",
        formats && (
          <Choices
            label="Formats"
            items={options.data?.formats}
            show={(suffix) => suffix.toUpperCase()}
            empty="Nothing is scanned yet."
            chosen={formats}
            onToggle={(suffix) => set({ formats: flip(formats, suffix) })}
          />
        ),
      )}
      <div className="grid gap-3 pt-4 sm:grid-cols-[8.5rem_minmax(0,1fr)]">
        <Label htmlFor={`${id}-sort`} className="sm:h-8">
          Order
        </Label>
        <Inline>
          <Select value={value.sort} onValueChange={(sort) => set({ sort: smartSorts.find((option) => option === sort) ?? "random" })}>
            <SelectTrigger id={`${id}-sort`} size="sm" className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {smartSorts.map((sort) => (
                <SelectItem key={sort} value={sort}>
                  {sortLabels[sort]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          at most
          <NumberInput id={`${id}-limit`} aria-label="Most tracks" value={value.limit} max={smartLimit.max} onChange={(limit) => limit && set({ limit })} />
          tracks
        </Inline>
      </div>
    </div>
  );
}

/** The rules' line, how many tracks they match, and why they can't be saved yet when they can't. */
export function SmartRulesStatus({ check }: { check: ReturnType<typeof useSmartRulesCheck> }) {
  return (
    <p className={cn("text-sm", check.error ? "text-destructive" : "text-muted-foreground")}>
      {check.error ?? (
        <>
          <span className="text-foreground">{check.summary}</span>
          {check.matches === undefined ? null : `. ${count(check.matches, "track")} match now.`}
        </>
      )}
    </p>
  );
}

/** One rule: its box and name on the left, and while it is on, its settings beside them. */
function RuleRow({ id, label, on, onToggle, children }: { id: string; label: string; on: boolean; onToggle: (on: boolean) => void; children: ReactNode }) {
  return (
    <div className="grid gap-3 border-b py-3 first:pt-0 sm:grid-cols-[8.5rem_minmax(0,1fr)]">
      <div className="flex h-8 items-center gap-2">
        <Checkbox id={id} checked={on} onCheckedChange={(checked) => onToggle(checked === true)} />
        <Label htmlFor={id}>{label}</Label>
      </div>
      {on ? <div className="min-w-0">{children}</div> : <p className="text-muted-foreground flex h-8 items-center text-sm max-sm:hidden">Any</p>}
    </div>
  );
}

/** Controls and words on one line, wrapping on a narrow screen. */
function Inline({ children }: { children: ReactNode }) {
  return <div className="flex min-h-8 flex-wrap items-center gap-2 text-sm">{children}</div>;
}

/** A low and a high end, either left empty for no end. */
function Between({
  id,
  value,
  unit,
  max,
  onChange,
}: {
  id: string;
  value: { min?: number; max?: number };
  unit?: string;
  max: number;
  onChange: (next: { min?: number; max?: number }) => void;
}) {
  return (
    <Inline>
      <NumberInput id={`${id}-min`} aria-label="From" placeholder="Any" value={value.min} max={max} onChange={(min) => onChange({ ...value, min })} />
      to
      <NumberInput id={`${id}-max`} aria-label="To" placeholder="Any" value={value.max} max={max} onChange={(next) => onChange({ ...value, max: next })} />
      {unit}
    </Inline>
  );
}

/**
 * A whole number typed in a short field, kept as typed while it is typed.
 * `onChange` hears the number, or undefined when the field is emptied; a
 * field that needs a number shows it again when left empty.
 */
function NumberInput({
  value,
  onChange,
  max,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange"> & { value: number | undefined; max: number; onChange: (value: number | undefined) => void }) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  return (
    <Input
      {...props}
      inputMode="numeric"
      className="h-8 w-20 tabular-nums"
      value={text}
      onChange={(event) => {
        const next = event.target.value.replace(/\D/g, "").slice(0, String(max).length);
        setText(next);
        onChange(next ? Math.min(Number(next), max) : undefined);
      }}
      onBlur={() => setText(value === undefined ? "" : String(value))}
    />
  );
}

/** A key that is pressed while its option is chosen. */
function Toggle({ label, title, chosen, onToggle, className }: { label: string; title?: string; chosen: boolean; onToggle: () => void; className?: string }) {
  return (
    <Button type="button" variant={chosen ? "default" : "outline"} size="sm" aria-pressed={chosen} title={title} className={className} onClick={onToggle}>
      {label}
    </Button>
  );
}

/** A wrapped set of keys, any number of them chosen. */
function Choices({
  label,
  items,
  chosen,
  onToggle,
  empty,
  show = (item) => item,
}: {
  label: string;
  items: string[] | undefined;
  chosen: string[];
  onToggle: (item: string) => void;
  empty: string;
  show?: (item: string) => string;
}) {
  if (!items) return <Skeleton className="h-16" />;
  // Chosen ones no longer in the library (a genre whose tracks went) stay, so they can be taken off.
  const all = [...items, ...chosen.filter((item) => !items.includes(item))];
  if (!all.length) return <p className="text-muted-foreground flex h-8 items-center text-sm">{empty}</p>;
  return (
    <div role="group" aria-label={label} className="flex max-h-40 flex-wrap gap-1 overflow-y-auto">
      {all.map((item) => (
        <Toggle key={item} label={show(item)} chosen={chosen.includes(item)} onToggle={() => onToggle(item)} className="normal-case tracking-normal" />
      ))}
    </div>
  );
}

/** `list` with `item` taken out if it is there, added at the end if not. */
function flip<T>(list: T[], item: T) {
  return list.includes(item) ? list.filter((other) => other !== item) : [...list, item];
}
