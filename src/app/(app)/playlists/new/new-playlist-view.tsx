"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { usePendingTracks } from "~/components/library/pending-tracks";
import { AudiencePicker } from "~/components/playlists/audience-picker";
import { FolderSelect } from "~/components/playlists/folder-select";
import { SmartRulesFields, SmartRulesStatus, useSmartRulesCheck } from "~/components/playlists/smart-rules-fields";
import { PageCrumb } from "~/components/shell/crumb";
import { Field, FormActions, FormSection, RadioCards } from "~/components/shell/form";
import { Page } from "~/components/shell/page";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import type { Audience } from "~/lib/audience";
import { emptyRules, type SmartRules } from "~/lib/smart-rules";
import { useTRPC } from "~/trpc/react";

const kinds = [
  { value: "plain", label: "Playlist", detail: "Tracks you add and order yourself." },
  { value: "smart", label: "Smart playlist", detail: "Filled from rules, such as a tempo or a key, and kept up to date." },
] as const;

/**
 * Names a new playlist and says where it goes and who can listen, which
 * starts as whatever its folder says. A smart one also takes its rules.
 * Tracks picked from a track's menu on the way here are added to a plain one
 * as it is made.
 */
export function NewPlaylistView({ folderId: startFolder }: { folderId: number | null }) {
  const trpc = useTRPC();
  const router = useRouter();
  const queryClient = useQueryClient();
  const pending = usePendingTracks();
  const [name, setName] = useState("");
  const [comment, setComment] = useState("");
  const [folderId, setFolderId] = useState(startFolder);
  const [audience, setAudience] = useState<Audience | null>(null);
  const [kind, setKind] = useState<(typeof kinds)[number]["value"]>("plain");
  const [rules, setRules] = useState<SmartRules>(emptyRules);
  const smart = kind === "smart";
  const check = useSmartRulesCheck(rules, { enabled: smart });
  const tree = useQuery(trpc.playlists.tree.queryOptions());
  const folder = tree.data?.folders.find((row) => row.id === folderId);
  const create = useMutation(
    trpc.playlists.create.mutationOptions({
      onSuccess: async (id) => {
        await queryClient.invalidateQueries(trpc.playlists.pathFilter());
        pending.clear();
        toast(`Created ${name.trim()}`);
        router.push(`/playlists/${id}`);
      },
    }),
  );

  return (
    <Page maxWidth="max-w-2xl">
      <PageCrumb label="New playlist" />
      <form
        className="flex flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate(smart ? { name, comment, folderId, audience, rules } : { name, comment, folderId, audience, trackIds: pending.trackIds });
        }}
      >
        <FormSection title="New playlist" className="grid gap-4">
          <RadioCards label="Kind" options={kinds} value={kind} onChange={setKind} />
          <Field label="Name" htmlFor="playlist-name" error={create.error?.message}>
            <Input id="playlist-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} autoFocus />
          </Field>
          <Field label="Description" htmlFor="playlist-comment" hint="Optional.">
            <Textarea id="playlist-comment" value={comment} onChange={(event) => setComment(event.target.value)} maxLength={500} rows={2} />
          </Field>
          <Field label="Folder" htmlFor="playlist-folder">
            <FolderSelect id="playlist-folder" value={folderId} onChange={setFolderId} />
          </Field>
          <AudiencePicker
            id="playlist-audience"
            value={audience}
            onChange={setAudience}
            follows={folder ? { name: folder.name, audience: folder.audience } : null}
          />
          {pending.trackIds.length && !smart ? (
            <p className="text-muted-foreground text-sm">
              Starts with {pending.label}.{" "}
              <button type="button" className="hover:text-foreground underline underline-offset-4" onClick={pending.clear}>
                Start empty instead
              </button>
            </p>
          ) : null}
        </FormSection>
        {smart ? (
          <FormSection title="Rules" description="A track is in when it meets every rule that is on." className="grid gap-4">
            <SmartRulesFields id="smart" value={rules} onChange={setRules} />
            <SmartRulesStatus check={check} />
          </FormSection>
        ) : null}
        <FormActions>
          <Button type="submit" variant="brand" disabled={!name.trim() || (smart && !!check.error)} pending={create.isPending}>
            Create playlist
          </Button>
          <Button variant="outline" asChild>
            <Link href="/playlists">Cancel</Link>
          </Button>
        </FormActions>
      </form>
    </Page>
  );
}
