import type { Metadata } from "next";

import { VisualiserLab } from "./visualiser-lab";

export const metadata: Metadata = { title: "Visualisers" };

export default function VisualisersPage() {
  return <VisualiserLab />;
}
