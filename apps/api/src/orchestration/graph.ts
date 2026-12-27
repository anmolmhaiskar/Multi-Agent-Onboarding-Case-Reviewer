import { END, START, StateGraph, type BaseCheckpointSaver } from "@langchain/langgraph";
import { createNodes, type ReviewDeps } from "./nodes.ts";
import { ReviewState } from "./state.ts";

/** Supervisor architecture. Specialists always report back to the supervisor, never to each other. */
export function buildReviewGraph(deps: ReviewDeps, checkpointer?: BaseCheckpointSaver) {
  const nodes = createNodes(deps);
  return new StateGraph(ReviewState)
    .addNode("initialize", nodes.initialize)
    .addNode("supervisor", nodes.supervisor, { ends: ["document_agent", "identity_agent", "risk_agent", "recommendation_agent", "fail_review"] })
    .addNode("document_agent", nodes.document)
    .addNode("identity_agent", nodes.identity)
    .addNode("risk_agent", nodes.risk)
    .addNode("recommendation_agent", nodes.recommendation, { ends: ["policy_evaluation", "fail_review"] })
    .addNode("policy_evaluation", nodes.policy, { ends: ["human_approval", "finalize"] })
    .addNode("human_approval", nodes.humanApproval)
    .addNode("finalize", nodes.finalize)
    .addNode("fail_review", nodes.failReview)
    .addEdge(START, "initialize")
    .addEdge("initialize", "supervisor")
    .addEdge("document_agent", "supervisor")
    .addEdge("identity_agent", "supervisor")
    .addEdge("risk_agent", "supervisor")
    .addEdge("human_approval", "finalize")
    .addEdge("finalize", END)
    .addEdge("fail_review", END)
    .compile(checkpointer ? { checkpointer } : {});
}
