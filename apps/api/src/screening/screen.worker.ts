import { bestMatch, buildWatchlist, normaliseName, type BestMatch } from "./match.ts";

export const WATCHLIST_SIZE = 50_000;

// Runs once in each thread. Later names reuse the prepared list.
const list = buildWatchlist(WATCHLIST_SIZE).map((name) => ({ name, normalised: normaliseName(name) }));

export default (name: string): BestMatch | null => bestMatch(name, list);
