import { navigationStarted } from "~/components/shell/navigation-line";

/** Next calls this whenever the router sets off for another page, however it was asked to. */
export const onRouterTransitionStart = navigationStarted;
