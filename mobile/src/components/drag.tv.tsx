import type { ReactNode } from "react";

/** Nothing is picked up with a remote: what could be on an iPad is only itself. */
export const Draggable = ({ children }: { children: ReactNode }) => children;
