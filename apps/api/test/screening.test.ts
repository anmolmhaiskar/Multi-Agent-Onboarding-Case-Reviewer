import { monitorEventLoopDelay } from "node:perf_hooks";
import { afterAll, describe, expect, it, vi } from "vitest";
import { watchlistCheck } from "../src/agents/risk/checks.ts";
import { similarity } from "../src/screening/match.ts";
import { WatchlistScreener } from "../src/screening/name-screener.ts";
import { loadSampleCases } from "../src/sample-cases.ts";

const screener = new WatchlistScreener();
afterAll(() => screener.close());

describe("name screening in worker threads", () => {
  it("flags only the sample customer whose name is close to an entry", async () => {
    const results = await Promise.all(loadSampleCases().map(async (c) => [c.id, (await screener.screen(c.customer.fullName)).status]));
    expect(Object.fromEntries(results)).toEqual({ clean: "clear", documents: "clear", risk: "clear", "name-variation": "clear", injection: "clear", watchlist: "match" });
  });

  it("ignores word order, case and accents", async () => {
    expect(await screener.screen("VOLTRANE, Kásimir")).toMatchObject({ status: "match", score: 1 });
  });

  it("keeps the main thread free while many names are compared", async () => {
    const delay = monitorEventLoopDelay({ resolution: 5 });
    delay.enable();
    const started = performance.now();
    await Promise.all(Array.from({ length: 12 }, () => screener.screen("Mira Halden")));
    delay.disable();
    // Comparing one name takes tens of milliseconds. Twelve in a row here would block for hundreds.
    expect(delay.max / 1e6).toBeLessThan((performance.now() - started) / 2);
  });

  it("reports a screening that runs out of time as unknown, never as clear", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const slow = new WatchlistScreener({ timeoutMs: 1 });
    const result = await slow.screen("Mira Halden");
    expect(result).toEqual({ status: "unavailable" });
    expect(watchlistCheck("Mira Halden", result)).toMatchObject({ status: "unknown", severity: "medium" });
    await slow.close();
    quiet.mockRestore();
  });

  it("scores by the share of letters that differ", () => {
    expect(similarity("kazimir", "kasimir")).toBeCloseTo(6 / 7);
    expect(similarity("", "")).toBe(0);
  });
});
