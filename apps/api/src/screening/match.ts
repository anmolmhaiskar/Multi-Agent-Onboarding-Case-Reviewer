/** Small seeded generator, so every thread builds exactly the same synthetic list. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const SYLLABLES = ["zor", "qua", "vek", "dru", "mox", "thal", "ryn", "ubo", "gax", "ilk", "wen", "pho", "jur", "skel", "nym", "bao", "tzu", "ogh", "fex", "lud"];
/** Invented. The sample case "watchlist" is one letter away from this name. */
const PLANTED = "Kasimir Voltrane";

/** Invented names only. This is not a real sanctions list. */
export function buildWatchlist(size: number): string[] {
  const random = seeded(2026);
  const word = () => Array.from({ length: 2 + Math.floor(random() * 2) }, () => SYLLABLES[Math.floor(random() * SYLLABLES.length)]).join("");
  return [PLANTED, ...Array.from({ length: size - 1 }, () => `${word()} ${word()}`)];
}

/** Word order, case and accents should not hide a match. */
export const normaliseName = (name: string): string =>
  name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}]+/u).filter(Boolean).sort().join(" ");

/** 1 means identical, 0 means nothing in common. Based on the number of single-letter edits. */
export function similarity(a: string, b: string): number {
  const longest = Math.max(a.length, b.length);
  if (longest === 0) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++)
      current[j] = Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = current;
  }
  return 1 - (previous[b.length] ?? longest) / longest;
}

export interface BestMatch {
  name: string;
  score: number;
}

export function bestMatch(name: string, list: readonly { name: string; normalised: string }[]): BestMatch | null {
  const target = normaliseName(name);
  let best: BestMatch | null = null;
  for (const entry of list) {
    const score = similarity(target, entry.normalised);
    if (!best || score > best.score) best = { name: entry.name, score };
  }
  return best;
}
