import { existsSync } from "node:fs";
import { join } from "node:path";
import { HumanDecisionSchema, NameCheckSchema, OnboardingCaseSchema, StartReviewSchema, type AppInfo, type StartedReview, type TraceLink } from "@onboarding/contracts";
import compression from "compression";
import express, { type Express, type Response } from "express";
import helmet from "helmet";
import type { Logger } from "pino";
import { z } from "zod";
import type { ReviewHub } from "../events/review-hub.ts";
import { failingMock } from "../llm/mock-model.ts";
import { traceUrl } from "../observability/tracing.ts";
import { ORIGINALS_DIR, originalFile } from "../original-documents.ts";
import { DecisionError } from "../orchestration/review-runner.ts";
import type { NameScreener } from "../screening/name-screener.ts";
import type { Insights } from "../services/insights.ts";
import type { ReviewDispatcher } from "../services/review-dispatcher.ts";
import { NotFoundError, type ReviewService } from "../services/review-service.ts";
import { errorHandler, RequestError, requestLog } from "./errors.ts";
import { reviewStream } from "./review-stream.ts";

export interface AppDeps {
  service: ReviewService;
  dispatcher: ReviewDispatcher;
  hub: ReviewHub;
  insights: Insights;
  screener: NameScreener;
  logger: Logger;
  info: AppInfo;
  mockDelayMs: number;
  /** The built dashboard. During development Vite serves it instead. */
  webRoot?: string;
}

/** Routes only translate between HTTP and the services. The rules live in the services and the policy. */
export function createApp({ service, dispatcher, hub, insights, screener, logger, info, mockDelayMs, webRoot }: AppDeps): { app: Express; endStreams: () => void } {
  const app = express();
  const streams = new Set<Response>();
  app.disable("x-powered-by");
  app.use(requestLog(logger));
  // The app is served over plain HTTP on this computer, so browsers must not be told to switch to HTTPS.
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } }, strictTransportSecurity: false }));
  // Compressing a live stream would hold its messages back.
  app.use(compression({ filter: (req, res) => !req.path.endsWith("/stream") && compression.filter(req, res) }));
  app.use(express.json({ limit: "100kb" }));

  app.param("id", (_req, _res, next, id: string) => {
    if (!z.uuid().safeParse(id).success) throw new NotFoundError("There is no review with that id.");
    next();
  });

  app.get("/api/health", async (_req, res) => {
    await service.ping();
    res.json({ status: "ok" });
  });
  app.get("/api/info", (_req, res) => void res.json(info));

  app.get("/api/cases", async (_req, res) => void res.json(await service.listCases()));
  app.post("/api/cases", async (req, res) => void res.status(201).json(await service.addCase(OnboardingCaseSchema.parse(req.body))));
  app.get("/api/cases/:caseId/reviews", async (req, res) => void res.json(await service.caseReviews(req.params.caseId)));
  app.get("/api/cases/:caseId/documents/:documentId", (req, res) => {
    const file = originalFile(req.params.caseId, req.params.documentId);
    if (!file) throw new NotFoundError("There is no original file for this document.");
    res.sendFile(file, { root: ORIGINALS_DIR, headers: { "cache-control": "private, max-age=3600" } });
  });

  app.post("/api/reviews", async (req, res) => {
    const { caseId, mode, simulateFailure } = StartReviewSchema.parse(req.body);
    if (simulateFailure && info.modelMode !== "mock") throw new RequestError("Failures can only be simulated when the application uses the simulated AI.");
    dispatcher.assertCapacity();
    const { review, created } = await service.create(caseId, mode);
    if (created) dispatcher.submit(review.id, simulateFailure ? failingMock(simulateFailure.agent, simulateFailure.kind, mockDelayMs) : undefined);
    res.status(created ? 202 : 200).json({ reviewId: review.id, created } satisfies StartedReview);
  });
  app.get("/api/reviews/:id", async (req, res) => void res.json(await service.detail(req.params.id)));
  app.get("/api/reviews/:id/stream", reviewStream({ service, hub, open: streams }));
  app.post("/api/reviews/:id/decision", async (req, res) => {
    const { id } = req.params;
    const decision = HumanDecisionSchema.parse(req.body);
    try {
      await service.decide(id, decision);
    } catch (error) {
      // If the decision was saved but the workflow could not finish, it is completed in the background.
      if (!(error instanceof DecisionError || error instanceof NotFoundError)) dispatcher.settleLater(id, error);
      throw error;
    }
    res.json(await service.detail(id));
  });

  app.get("/api/monitoring", async (_req, res) => void res.json(await insights.monitoring()));
  app.get("/api/rules", async (_req, res) => void res.json(await insights.rules()));
  app.get("/api/screening", async (_req, res) => void res.json(await insights.screening()));
  app.post("/api/screening/check", async (req, res) => void res.json(await screener.screen(NameCheckSchema.parse(req.body).name)));
  // Asked for only on a click, because LangSmith has to be contacted to know the address.
  app.get("/api/tracing", async (_req, res) => void res.json({ url: await traceUrl() } satisfies TraceLink));
  app.get("/api/reviews/:id/trace", async (req, res) => void res.json({ url: await traceUrl(req.params.id) } satisfies TraceLink));
  app.use("/api", () => {
    throw new NotFoundError("There is no such address.");
  });

  if (webRoot && existsSync(webRoot)) {
    // File names contain a hash of their content, so browsers may keep them forever.
    app.use("/assets", express.static(join(webRoot, "assets"), { immutable: true, maxAge: "1y", fallthrough: false }));
    app.use(express.static(webRoot, { index: false }));
    app.get("/{*path}", (_req, res) => void res.sendFile(join(webRoot, "index.html"), { headers: { "cache-control": "no-cache" } }));
  }
  app.use(errorHandler(logger));
  return { app, endStreams: () => streams.forEach((res) => res.end()) };
}
