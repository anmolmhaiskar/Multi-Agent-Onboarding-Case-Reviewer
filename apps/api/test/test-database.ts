import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, beforeEach } from "vitest";
import { connect, setUpDatabase, type Connection } from "../src/db/client.ts";

const SERVER = process.env["TEST_DATABASE_SERVER"] ?? "postgres://onboarding:onboarding@127.0.0.1:5433";

async function admin(statement: string) {
  const client = new pg.Client(`${SERVER}/postgres`);
  await client.connect();
  try { await client.query(statement); } finally { await client.end(); }
}

/** A new database for each test file, so tests never touch your own reviews. */
export function useTestDatabase(label: string): () => Connection {
  const name = `onboarding_test_${label}_${process.pid}`;
  let connection: Connection;
  beforeAll(async () => {
    await admin(`create database ${name}`);
    connection = connect(`${SERVER}/${name}`);
    await setUpDatabase(connection);
  });
  afterAll(async () => {
    await connection.close();
    await admin(`drop database ${name}`);
  });
  beforeEach(() => connection.db.execute(sql`truncate reviews cascade`));
  return () => connection;
}
