import type { Monitoring } from "@onboarding/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { pairs, WorkflowGraph } from "../src/features/monitoring/workflow-graph.tsx";

const data: Monitoring = {
  reviews: { failed: 1, awaiting_approval: 2 }, averageMs: null, failures: [],
  steps: [{ step: "risk", runs: 4, failed: 1, retried: 1, averageMs: 10 }],
  graph: { nodes: ["supervisor", "risk_agent", "human_approval", "brand_new_step"], edges: [{ from: "supervisor", to: "risk_agent", conditional: true }, { from: "risk_agent", to: "supervisor", conditional: false }] },
};

describe("workflow picture", () => {
  it("shows failures and waiting reviews, and never hides a step it does not know", () => {
    const html = renderToStaticMarkup(<WorkflowGraph data={data} />);
    for (const text of ["1 of 4 failed", "2 waiting now", "brand_new_step"]) expect(html).toContain(text);
  });
  it("draws a way there and back as one line", () => {
    expect(pairs(data.graph.edges)).toEqual([{ from: "supervisor", to: "risk_agent", conditional: true, both: true }]);
  });
});
