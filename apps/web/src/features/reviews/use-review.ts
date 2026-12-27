import type { StreamMessage } from "@onboarding/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { casesQuery, reviewQuery } from "../../lib/queries.ts";
import { applyMessage, isFinished } from "./review-model.ts";

const POLL_MS = 3_000;
const REOPEN_MS = 4_000;

/**
 * Loads a review and keeps it up to date from the live stream. The query cache is the only copy of the data.
 * While the stream is down, the page asks for the review every few seconds instead.
 */
export function useReview(id: string) {
  const client = useQueryClient();
  const [connected, setConnected] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const query = useQuery({ ...reviewQuery(id), refetchInterval: ({ state }) => (!connected && state.data && !isFinished(state.data.status) ? POLL_MS : false) });
  const live = query.data !== undefined && !isFinished(query.data.status);

  useEffect(() => {
    if (!live) return;
    const source = new EventSource(`/api/reviews/${encodeURIComponent(id)}/stream`);
    let reopen: ReturnType<typeof setTimeout> | undefined;
    const receive = (event: MessageEvent<string>) => {
      const message = JSON.parse(event.data) as StreamMessage;
      client.setQueryData(reviewQuery(id).queryKey, (current) => applyMessage(current, message));
      if (message.kind === "snapshot" && isFinished(message.review.status)) source.close();
    };
    for (const kind of ["snapshot", "event", "step"]) source.addEventListener(kind, receive);
    source.onopen = () => setConnected(true);
    source.onerror = () => {
      setConnected(false);
      // The browser reconnects after a dropped connection, but gives up after an error answer.
      if (source.readyState === EventSource.CLOSED) reopen = setTimeout(() => setAttempt((n) => n + 1), REOPEN_MS);
    };
    return () => {
      clearTimeout(reopen);
      source.close();
    };
  }, [client, id, live, attempt]);

  const status = query.data?.status;
  useEffect(() => { if (status) void client.invalidateQueries(casesQuery); }, [client, status]);

  return { review: query.data, error: query.error, retry: () => void query.refetch(), reconnecting: live && !connected };
}
