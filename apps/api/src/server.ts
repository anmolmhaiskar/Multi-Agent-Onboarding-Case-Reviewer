import { fileURLToPath } from "node:url";
import { pino } from "pino";
import { approvalTtlFromEnv, databaseUrlFromEnv, hostFromEnv, loadEnvFile, mockDelayFromEnv, modelFromEnv, portFromEnv, tracingFromEnv } from "./config/env.ts";
import { connect } from "./db/client.ts";
import { ReviewHub } from "./events/review-hub.ts";
import { createApp } from "./http/app.ts";
import { flushTraces, reportError, startTracing } from "./observability/tracing.ts";
import { WatchlistScreener } from "./screening/name-screener.ts";
import { Insights } from "./services/insights.ts";
import { ReviewDispatcher } from "./services/review-dispatcher.ts";
import { ReviewService } from "./services/review-service.ts";

const SHUTDOWN_GRACE_MS = 10_000;
const EXPIRY_CHECK_MS = 60_000;

loadEnvFile();
const logger = pino({ name: "onboarding-api" });
const tracing = startTracing(tracingFromEnv(process.env));
const model = modelFromEnv(process.env);
const connection = connect(databaseUrlFromEnv(process.env));
const screener = new WatchlistScreener();
const hub = new ReviewHub();
const service = new ReviewService({ ...connection, model, screener, approvalTtlMs: approvalTtlFromEnv(process.env), onMessage: hub.publish });
const dispatcher = new ReviewDispatcher(service);
const { app, endStreams } = createApp({
  service, dispatcher, hub, screener, logger,
  insights: new Insights(connection.db),
  info: { modelMode: model.mode },
  mockDelayMs: mockDelayFromEnv(process.env),
  webRoot: fileURLToPath(new URL("../../web/dist", import.meta.url)),
});

try {
  await service.expireOverdue();
  const { finished, failed } = await service.recover();
  if (finished + failed > 0) logger.info({ finished, failed }, "cleaned up interrupted reviews");
} catch (error) {
  logger.fatal({ reason: error instanceof Error ? error.message.split("\n")[0] : "unknown" }, "The database is not ready. Run: pnpm db:setup");
  process.exit(1);
}

const expiry = setInterval(() => service.expireOverdue().catch(() => logger.warn("could not check for expired reviews")), EXPIRY_CHECK_MS);

// Local only by default. There is no login yet, so other computers must not reach it.
const server = app.listen(portFromEnv(process.env), hostFromEnv(process.env), (error) => {
  if (error) {
    logger.fatal({ reason: error.message }, "could not start");
    process.exit(1);
  }
  logger.info({ address: server.address(), model: model.mode, tracing: tracing?.project ?? "off" }, "ready");
});

let stopping = false;
async function shutDown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "stopping");
  clearInterval(expiry);
  server.close();
  await dispatcher.stop(SHUTDOWN_GRACE_MS);
  endStreams();
  await flushTraces();
  await screener.close();
  await connection.close();
  process.exit(0);
}
// After an unexpected exception the state cannot be trusted, so the process records it and ends. The next start cleans up.
process.on("uncaughtException", (error) => {
  logger.fatal({ reason: error.message.split("\n")[0] }, "unexpected error");
  reportError("Unexpected error", error);
  void flushTraces().finally(() => process.exit(1));
});
process.on("SIGINT", shutDown);
process.on("SIGTERM", shutDown);
