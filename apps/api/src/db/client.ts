import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { loadSampleCases } from "../sample-cases.ts";
import * as schema from "./schema.ts";

export function connect(databaseUrl: string) {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10, connectionTimeoutMillis: 5_000 });
  // An idle connection can drop, for example when Postgres restarts. The pool replaces it.
  pool.on("error", (error) => console.error("[database]", error.message));
  return {
    pool,
    db: drizzle(pool, { schema }),
    /** LangGraph's own state, kept apart from our tables. */
    checkpointer: new PostgresSaver(pool, undefined, { schema: "langgraph" }),
    close: () => pool.end(),
  };
}
export type Connection = ReturnType<typeof connect>;
export type Database = Connection["db"];

/** Safe to run again. Existing reviews are kept. */
export async function setUpDatabase({ db, checkpointer }: Connection): Promise<void> {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)) });
  await checkpointer.setup();
  for (const payload of loadSampleCases())
    await db.insert(schema.cases).values({ id: payload.id, title: payload.title, payload })
      .onConflictDoUpdate({ target: schema.cases.id, set: { title: payload.title, payload } });
}
