import type { ApiError, AppInfo, CaseListItem, HumanDecision, Monitoring, NameCheck, OnboardingCase, ReviewDetail, ReviewSummary, RuleBook, ScreeningRow, StartedReview, StartReview, TraceLink } from "@onboarding/contracts";

/** Any failed request, with a message that can be shown as it is. */
export class RequestFailed extends Error {
  readonly status: number;
  readonly details: readonly string[];
  constructor(message: string, status: number, details: readonly string[] = []) {
    super(message);
    this.status = status;
    this.details = details;
  }
  /** True when trying again could help: no connection, or a fault on the server. */
  get temporary(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

async function request<T>(path: string, options: { signal?: AbortSignal; body?: unknown } = {}): Promise<T> {
  const init: RequestInit = {};
  if (options.signal) init.signal = options.signal;
  if (options.body !== undefined) Object.assign(init, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(options.body) });
  let response: Response;
  try {
    response = await fetch(`/api${path}`, init);
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new RequestFailed("The server cannot be reached. Check that it is running.", 0);
  }
  if (response.ok) return (await response.json()) as T;
  const problem = (await response.json().catch(() => null)) as ApiError | null;
  throw new RequestFailed(problem?.error.message ?? "The server did not answer properly. Try again in a moment.", response.status, problem?.error.details);
}

export const api = {
  info: (signal?: AbortSignal) => request<AppInfo>("/info", signal ? { signal } : {}),
  cases: (signal?: AbortSignal) => request<CaseListItem[]>("/cases", signal ? { signal } : {}),
  caseReviews: (caseId: string, signal?: AbortSignal) => request<ReviewSummary[]>(`/cases/${encodeURIComponent(caseId)}/reviews`, signal ? { signal } : {}),
  addCase: (body: unknown) => request<OnboardingCase>("/cases", { body }),
  startReview: (body: StartReview) => request<StartedReview>("/reviews", { body }),
  review: (id: string, signal?: AbortSignal) => request<ReviewDetail>(`/reviews/${encodeURIComponent(id)}`, signal ? { signal } : {}),
  monitoring: (signal?: AbortSignal) => request<Monitoring>("/monitoring", signal ? { signal } : {}),
  screening: (signal?: AbortSignal) => request<ScreeningRow[]>("/screening", signal ? { signal } : {}),
  checkName: (name: string) => request<NameCheck>("/screening/check", { body: { name } }),
  rules: (signal?: AbortSignal) => request<RuleBook>("/rules", signal ? { signal } : {}),
  projectTraces: () => request<TraceLink>("/tracing"),
  reviewTrace: (id: string) => request<TraceLink>(`/reviews/${encodeURIComponent(id)}/trace`),
  decide: (id: string, body: HumanDecision) => request<ReviewDetail>(`/reviews/${encodeURIComponent(id)}/decision`, { body }),
};
