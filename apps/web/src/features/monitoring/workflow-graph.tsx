import type { Monitoring, StepName } from "@onboarding/contracts";

const WIDTH = 160;
const HEIGHT = 58;

/** Where each step is drawn. The steps and arrows come from the server; only the position and the words are chosen here. */
const PLACES: Record<string, { x: number; y: number; title: string; steps?: StepName[] }> = {
  __start__: { x: 10, y: 190, title: "Start" },
  initialize: { x: 130, y: 190, title: "Basic facts", steps: ["coded_checks"] },
  document_agent: { x: 330, y: 20, title: "Document check", steps: ["document"] },
  identity_agent: { x: 510, y: 20, title: "Identity check", steps: ["identity"] },
  risk_agent: { x: 690, y: 20, title: "Risk check", steps: ["risk"] },
  supervisor: { x: 510, y: 190, title: "Coordinator", steps: ["supervisor_briefing", "supervisor_review"] },
  recommendation_agent: { x: 510, y: 330, title: "AI recommendation", steps: ["recommendation"] },
  policy_evaluation: { x: 720, y: 330, title: "Approval rules", steps: ["policy"] },
  human_approval: { x: 930, y: 235, title: "Person decides" },
  finalize: { x: 930, y: 330, title: "Save the outcome" },
  fail_review: { x: 300, y: 440, title: "Stop safely" },
  __end__: { x: 1125, y: 330, title: "End" },
};
const isPoint = (node: string) => node === "__start__" || node === "__end__";
const widthOf = (node: string) => (isPoint(node) ? 70 : WIDTH);

export function WorkflowGraph({ data }: { data: Monitoring }) {
  // A step that is new in the code still appears, in a row at the bottom.
  const unknown = data.graph.nodes.filter((n) => !PLACES[n]);
  const place = (node: string) => PLACES[node] ?? { x: 10 + unknown.indexOf(node) * (WIDTH + 20), y: 530, title: node, steps: undefined };
  const waiting = data.reviews.awaiting_approval ?? 0;
  const note = (node: string): { text: string; failed: boolean } => {
    if (node === "human_approval") return { text: waiting === 0 ? "nobody is waiting" : `${waiting} waiting now`, failed: false };
    const steps = data.steps.filter((s) => place(node).steps?.includes(s.step));
    const runs = steps.reduce((sum, s) => sum + s.runs, 0);
    const failures = steps.reduce((sum, s) => sum + s.failed, 0);
    return { text: !place(node).steps ? "" : failures > 0 ? `${failures} of ${runs} failed` : runs === 0 ? "not used yet" : `${runs} done`, failed: failures > 0 };
  };
  return (
    <div tabIndex={0} role="group" aria-label="Workflow, scrollable" className="overflow-x-auto">
      <svg viewBox={`0 0 1200 ${unknown.length > 0 ? 600 : 510}`} role="img" aria-label="How a review moves through its steps" className="w-full min-w-[62rem]">
        <defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#8a91ad" /></marker></defs>
        {pairs(data.graph.edges).map((e) => (
          <path key={`${e.from}>${e.to}`} d={arrow({ ...place(e.from), w: widthOf(e.from) }, { ...place(e.to), w: widthOf(e.to) })} fill="none" stroke="#8a91ad" strokeWidth="1.6" strokeDasharray={e.conditional ? "5 4" : undefined} markerEnd="url(#arrow)" markerStart={e.both ? "url(#arrow)" : undefined} />
        ))}
        {data.graph.nodes.map((node) => {
          const { x, y, title } = place(node);
          const { text, failed } = note(node);
          const w = widthOf(node);
          return (
            <g key={node} transform={`translate(${x} ${y})`}>
              <rect width={w} height={HEIGHT} rx={isPoint(node) ? HEIGHT / 2 : 14} className={isPoint(node) ? "fill-navy" : failed ? "fill-bad-bg stroke-bad" : "fill-white stroke-brand"} strokeWidth="1.5" />
              <text x={w / 2} y={text ? 25 : 34} textAnchor="middle" className={`text-[15px] font-semibold ${isPoint(node) ? "fill-white" : "fill-ink"}`}>{title}</text>
              {text && <text x={w / 2} y={44} textAnchor="middle" className={`text-[13px] ${failed ? "fill-bad font-semibold" : "fill-soft"}`}>{text}</text>}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

type Edge = Monitoring["graph"]["edges"][number];
/** "There" and "back again" become one line with two arrow heads. */
export const pairs = (edges: readonly Edge[]): (Edge & { both: boolean })[] =>
  edges.flatMap((e, i) => {
    const back = edges.findIndex((other) => other.from === e.to && other.to === e.from);
    return back !== -1 && back < i ? [] : [{ ...e, both: back !== -1 }];
  });

interface Box { x: number; y: number; w: number }
/** A soft curve between the two sides that face each other. */
function arrow(a: Box, b: Box): string {
  const [ax, ay, bx, by] = [a.x + a.w / 2, a.y + HEIGHT / 2, b.x + b.w / 2, b.y + HEIGHT / 2];
  const gapX = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
  if (gapX > 0 && Math.abs(by - ay) < 100) {
    const right = bx > ax ? 1 : -1;
    const [x1, x2] = [ax + (right * a.w) / 2, bx - (right * b.w) / 2];
    const mid = (x1 + x2) / 2;
    return `M${x1} ${ay}C${mid} ${ay} ${mid} ${by} ${x2} ${by}`;
  }
  const down = by > ay ? 1 : -1;
  // A long way: pass under the other boxes and turn up at the end.
  if (gapX > 2 * WIDTH) return `M${a.x + a.w} ${ay}H${bx - 40}Q${bx} ${ay} ${bx} ${ay + down * 40}V${by - (down * HEIGHT) / 2}`;
  const [y1, y2] = [ay + (down * HEIGHT) / 2, by - (down * HEIGHT) / 2];
  const mid = (y1 + y2) / 2;
  return `M${ax} ${y1}C${ax} ${mid} ${bx} ${mid} ${bx} ${y2}`;
}
