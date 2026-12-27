import { Client } from "langsmith";
import { getCurrentRunTree, traceable } from "langsmith/traceable";

/**
 * Sends traces to LangSmith when it is switched on. When it is off, every function here just runs the work.
 *
 * LangGraph and LangChain trace themselves. What they cannot know is that this application turns failures into
 * ordinary results, so that one broken agent does not break the review. `traced` reports those as errors.
 */
export interface Tracing {
  readonly client: Client;
  readonly project: string;
}

const FLUSH_MS = 3_000;
const LINK_MS = 5_000;
let active: Tracing | null = null;

export function startTracing(settings: { apiKey: string; project: string; endpoint?: string | undefined } | null): Tracing | null {
  active = settings && {
    project: settings.project,
    client: new Client({ apiKey: settings.apiKey, ...(settings.endpoint ? { apiUrl: settings.endpoint } : {}) }),
  };
  return active;
}

/** Sends what is still waiting. LangSmith being slow or down must never hold up the application. */
export async function flushTraces(): Promise<void> {
  if (!active) return;
  await within(FLUSH_MS, active.client.flush());
}

/** `null` when the work fails or takes too long. The LangSmith client can keep trying for half a minute. */
async function within<T>(ms: number, work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  try {
    return await Promise.race([work.catch(() => null), limit]);
  } finally {
    clearTimeout(timer);
  }
}

export interface TraceSpec {
  name: string;
  kind?: "chain" | "tool";
  inputs: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  tags?: string[];
  /** Gives the trace a known id, so it can be opened later. */
  id?: string;
}

/**
 * Runs `work` as one step of the trace. An exception is recorded and thrown again, as usual.
 * `failure` looks at the result. If it returns an error, the step is shown as failed, but the caller still gets the result.
 */
export async function traced<T>(spec: TraceSpec, work: () => Promise<T>, failure: (result: T) => Error | null = () => null): Promise<T> {
  if (!active) return work();
  let finished: { result: T } | undefined;
  const run = traceable(
    async (_inputs: Record<string, unknown>) => {
      const result = await work();
      finished = { result };
      const error = failure(result);
      if (error) {
        // A failed step normally loses its output, but a rejected answer is what someone needs to see.
        const step = getCurrentRunTree(true);
        if (step) step.outputs = asRecord(result);
        throw error;
      }
      return asRecord(result);
    },
    {
      name: spec.name, run_type: spec.kind ?? "chain", client: active.client, project_name: active.project, tracingEnabled: true,
      ...(spec.id ? { id: spec.id } : {}), ...(spec.metadata ? { metadata: spec.metadata } : {}), ...(spec.tags ? { tags: spec.tags } : {}),
    },
  );
  try {
    await run(spec.inputs);
  } catch (error) {
    if (!finished) throw error;
  }
  if (!finished) throw new Error(`The traced step "${spec.name}" ended without a result.`);
  return finished.result;
}

/** Records a problem that happened outside a review, such as a failed request. */
export function reportError(name: string, error: unknown, metadata: Record<string, unknown> = {}): void {
  if (!active) return;
  // Only the first line, because database errors can repeat the data that was sent.
  const reason = new Error((error instanceof Error ? error.message : String(error)).split("\n")[0]?.slice(0, 300));
  reason.name = error instanceof Error ? error.name : "Error";
  void traced({ name, inputs: metadata, metadata, tags: ["application-error"] }, () => Promise.reject(reason)).catch(() => {});
}

/** The page of one trace, or of the whole project. `null` while LangSmith does not know it yet. */
export async function traceUrl(traceId?: string): Promise<string | null> {
  if (!active) return null;
  const { client, project } = active;
  if (!traceId) return within(LINK_MS, client.getProjectUrl({ projectName: project }));
  return within(LINK_MS, client.readProject({ projectName: project })
    .then(({ id }) => client.runs.getURL(traceId, { project_id: id, trace_id: traceId })).then(({ url }) => url ?? null));
}

const asRecord = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? { ...value } : { result: value });
