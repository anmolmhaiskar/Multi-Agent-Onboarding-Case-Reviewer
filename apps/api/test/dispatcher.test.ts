import { describe, expect, it, vi } from "vitest";
import { BusyError, ReviewDispatcher } from "../src/services/review-dispatcher.ts";
import type { ReviewRow } from "../src/services/review-service.ts";

const tick = () => new Promise((r) => setTimeout(r, 5));

function fakeService() {
  const finish: (() => void)[] = [];
  const run = vi.fn((_id: string) => new Promise<ReviewRow>((resolve) => finish.push(() => resolve({} as ReviewRow))));
  return { finish, run, settle: vi.fn(async (_id: string) => "failed" as const) };
}

describe("review dispatcher", () => {
  it("runs a limited number together and refuses work when the waiting line is full", async () => {
    const service = fakeService();
    const dispatcher = new ReviewDispatcher(service, { concurrency: 2, maxWaiting: 1 });
    ["a", "b", "c"].forEach((id) => dispatcher.submit(id));
    await tick();
    expect(service.run).toHaveBeenCalledTimes(2);
    expect(() => dispatcher.assertCapacity()).toThrow(BusyError);
    service.finish[0]?.();
    await tick();
    expect(service.run).toHaveBeenCalledTimes(3);
    expect(() => dispatcher.assertCapacity()).not.toThrow();
  });

  it("keeps trying to close a review whose result could not be saved", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const service = fakeService();
    service.run.mockRejectedValue(new Error("connection lost"));
    service.settle.mockRejectedValueOnce(new Error("still down"));
    const dispatcher = new ReviewDispatcher(service, { retryDelaysMs: [1, 1, 1] });
    dispatcher.submit("a");
    await vi.waitFor(() => expect(service.settle).toHaveBeenCalledTimes(2));
    await tick();
    expect(service.settle).toHaveBeenCalledTimes(2);
    quiet.mockRestore();
  });

  it("does not start waiting reviews after it was told to stop", async () => {
    const service = fakeService();
    const dispatcher = new ReviewDispatcher(service, { concurrency: 1 });
    dispatcher.submit("a");
    dispatcher.submit("b");
    await tick();
    const stopped = dispatcher.stop(1_000);
    service.finish[0]?.();
    await stopped;
    expect(service.run).toHaveBeenCalledTimes(1);
    expect(() => dispatcher.assertCapacity()).toThrow(BusyError);
  });
});
