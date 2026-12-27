import type { ReviewMessage, StreamMessage } from "@onboarding/contracts";
import type { RequestHandler, Response } from "express";
import type { ReviewHub } from "../events/review-hub.ts";
import type { ReviewService } from "../services/review-service.ts";

const HEARTBEAT_MS = 15_000;
const FINISHED = new Set(["completed", "failed", "expired"]);

/**
 * Live updates as server-sent events. Every connection begins with a full snapshot,
 * so a browser that lost its connection catches up simply by connecting again.
 */
export function reviewStream({ service, hub, open }: { service: Pick<ReviewService, "detail">; hub: ReviewHub; open: Set<Response> }): RequestHandler<{ id: string }> {
  return async (req, res) => {
    const { id } = req.params;
    // Listen first and read second. A change saved in between is then sent twice, never lost.
    const early: ReviewMessage[] = [];
    let receive = (message: ReviewMessage): void => void early.push(message);
    const unsubscribe = hub.subscribe(id, (message) => receive(message));
    res.on("close", unsubscribe);

    let review;
    try {
      review = await service.detail(id);
    } catch (error) {
      unsubscribe();
      throw error;
    }
    if (res.destroyed) return;

    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" });
    open.add(res);
    const heartbeat = setInterval(() => res.write(": still here\n\n"), HEARTBEAT_MS);
    res.on("close", () => {
      clearInterval(heartbeat);
      open.delete(res);
    });

    const send = (message: StreamMessage) => {
      if (res.writable) res.write(`event: ${message.kind}\ndata: ${JSON.stringify(message)}\n\n`);
      if (message.kind === "snapshot" && FINISHED.has(message.review.status)) res.end();
    };
    const deliver = async (message: ReviewMessage) => {
      if (res.writable) send(message.kind === "status" ? { kind: "snapshot", review: await service.detail(id) } : message);
    };

    send({ kind: "snapshot", review });
    // One at a time, so a snapshot that is still being read cannot be overtaken.
    let queue = Promise.resolve();
    receive = (message) => {
      queue = queue.then(() => deliver(message)).catch(() => void res.end()); // The browser reconnects by itself.
    };
    early.forEach((message) => receive(message));
  };
}
