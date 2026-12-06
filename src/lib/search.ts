/** The kinds a search finds on the server. Playlists are matched in the browser, from the list it already has. */
export const searchKinds = ["artists", "albums", "tracks"] as const;
export type SearchKind = (typeof searchKinds)[number];

/** The most of one kind a search lists when asked for all of it, as many as an artist's page lists. */
export const searchAllCap = 2000;

/** The kind named in a results page's `?all=`, if it is one. */
export const parseSearchKind = (value: string | null | undefined) => searchKinds.find((kind) => kind === value);

/** The results page for a query, or for all of one kind it found. */
export const searchHref = (query: string, all?: SearchKind) => `/search?q=${encodeURIComponent(query.trim())}${all ? `&all=${all}` : ""}`;
