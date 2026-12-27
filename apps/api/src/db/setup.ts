import { databaseUrlFromEnv, loadEnvFile } from "../config/env.ts";
import { connect, setUpDatabase } from "./client.ts";

loadEnvFile();
const connection = connect(databaseUrlFromEnv(process.env));
try {
  await setUpDatabase(connection);
  console.log("Database is ready, with the sample cases loaded.");
} finally {
  await connection.close();
}
