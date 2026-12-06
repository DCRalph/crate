"use client";

import { useQuery } from "@tanstack/react-query";
import { Copy } from "lucide-react";

import { VersionRows, VersionsSkeleton, versionsWord } from "~/components/library/versions";
import { Empty, LoadError } from "~/components/shell/states";
import { useTRPC } from "~/trpc/react";

/**
 * Every set of copies in the library, for tidying up: the same version of a
 * song in more than one file, one card of print to a set, with the folder
 * each copy sits in. Read only; the files on disk are the truth.
 */
export function Duplicates() {
  const query = useQuery(useTRPC().versions.duplicates.queryOptions());
  if (query.isError) return <LoadError error={query.error} />;
  if (!query.data) return <VersionsSkeleton rows={6} />;
  if (!query.data.length) return <Empty icon={Copy}>No copies found.</Empty>;
  return (
    <div className="animate-arrive flex flex-col gap-3">
      {query.data.map((set) => {
        const first = set[0]!;
        return (
          <section key={first.id} aria-label={`${first.title}, ${first.artistName}`} className="print rounded-lg px-3 py-2 shadow-[0_1px_2px_rgb(0_0_0/0.14)] sm:px-4">
            <header className="flex items-baseline gap-3 border-b pb-1.5">
              <h2 className="min-w-0 truncate font-medium">{first.title}</h2>
              <p className="text-muted-foreground min-w-0 flex-1 truncate text-sm">{first.artistName}</p>
              <p className="text-muted-foreground shrink-0 text-xs tabular-nums">{versionsWord(set.length, true)}</p>
            </header>
            <VersionRows tracks={set} from={`duplicates:${first.id}`} />
          </section>
        );
      })}
    </div>
  );
}
