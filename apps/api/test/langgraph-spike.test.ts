import { Annotation, Command, END, MemorySaver, Send, START, StateGraph, interrupt, isInterrupted } from "@langchain/langgraph";
import { expect, it } from "vitest";

it("Command + parallel Send keeps its update, joins once and resumes without re-running workers", async () => {
  const State = Annotation.Root({
    turns: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
    a: Annotation<string | undefined>(),
    b: Annotation<string | undefined>(),
    log: Annotation<string[]>({ reducer: (x, y) => x.concat(y), default: () => [] }),
    human: Annotation<string | undefined>(),
  });
  const calls: string[] = [];
  const inputs: unknown[] = [];
  const worker = (key: "a" | "b", ms: number) => async (input: unknown) => {
    calls.push(key); inputs.push(input);
    await new Promise((r) => setTimeout(r, ms));
    return { [key]: "done" };
  };
  const graph = new StateGraph(State)
    .addNode("supervisor", (s) => {
      calls.push("supervisor");
      return s.turns === 0
        ? new Command({ update: { turns: 1, log: ["briefed"] }, goto: [new Send("wa", { only: "a" }), new Send("wb", { only: "b" })] })
        : new Command({ update: { turns: 2, log: [`joined ${s.a} ${s.b}`] }, goto: "approve" });
    }, { ends: ["wa", "wb", "approve"] })
    .addNode("wa", worker("a", 5))
    .addNode("wb", worker("b", 60))
    .addNode("approve", () => ({ human: interrupt<string, string>("decide") }))
    .addEdge(START, "supervisor").addEdge("wa", "supervisor").addEdge("wb", "supervisor").addEdge("approve", END)
    .compile({ checkpointer: new MemorySaver() });
  const config = { configurable: { thread_id: "1" }, recursionLimit: 15 };
  const paused = await graph.invoke({}, config);
  expect(isInterrupted(paused)).toBe(true);
  expect(calls).toEqual(["supervisor", "a", "b", "supervisor"]);
  expect(inputs).toEqual([{ only: "a" }, { only: "b" }]);
  const end = await graph.invoke(new Command({ resume: "yes" }), config);
  expect(end).toMatchObject({ turns: 2, human: "yes", log: ["briefed", "joined done done"] });
  expect(calls).toHaveLength(4);
});
