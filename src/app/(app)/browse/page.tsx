import type { Metadata } from "next";

import { getSession } from "~/server/auth/session";
import { BrowseView } from "./browse-view";

export const metadata: Metadata = { title: "Browse" };

export default async function BrowsePage() {
  const session = await getSession();
  return <BrowseView isAdmin={session?.user.role === "admin"} />;
}
