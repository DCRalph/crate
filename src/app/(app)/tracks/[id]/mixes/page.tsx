import type { Metadata } from "next";

import { idParam } from "~/lib/params";
import { MixesView } from "./mixes-view";

export const metadata: Metadata = { title: "Mixes with" };

export default async function MixesPage({ params }: { params: Promise<{ id: string }> }) {
  return <MixesView id={idParam((await params).id)} />;
}
