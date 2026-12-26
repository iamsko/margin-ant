// Live editing: while it is on, windows show their screens from the development server.

/** True while this window shows its screens from the development server. */
export const onDevServer = () => typeof location !== "undefined" && location.origin === "http://localhost:1420";

/** The address for a new window's screens: the same place this window's screens come from. */
export const screenUrl = (path: string) => onDevServer() ? `${location.origin}/${path}` : path;
