import { QueryClient, queryOptions } from "@tanstack/react-query";
import { api, RequestFailed } from "./api.ts";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 10_000, retry: (count, error) => count < 2 && error instanceof RequestFailed && error.temporary },
  },
});

const ACTIVE = new Set(["queued", "running"]);

export const infoQuery = queryOptions({ queryKey: ["info"], queryFn: ({ signal }) => api.info(signal), staleTime: Infinity });
export const casesQuery = queryOptions({
  queryKey: ["cases"],
  queryFn: ({ signal }) => api.cases(signal),
  // The list refreshes by itself only while some review is running.
  refetchInterval: ({ state }) => (state.data?.some((c) => c.latestReview && ACTIVE.has(c.latestReview.status)) ? 3_000 : false),
});
/** The live stream keeps this up to date, so it never becomes stale by age. */
export const reviewQuery = (id: string) => queryOptions({ queryKey: ["review", id], queryFn: ({ signal }) => api.review(id, signal), staleTime: Infinity });
