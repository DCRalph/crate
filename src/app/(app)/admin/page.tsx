import type { Metadata } from "next";

import { OverviewView } from "./overview-view";

export const metadata: Metadata = { title: "Admin" };

export default function AdminPage() {
  return <OverviewView />;
}
