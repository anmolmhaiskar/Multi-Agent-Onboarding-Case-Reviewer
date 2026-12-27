import { randomUUID } from "node:crypto";
import type { ApiError } from "@onboarding/contracts";
import type { ErrorRequestHandler, RequestHandler } from "express";
import type { Logger } from "pino";
import { ZodError } from "zod";
import { reportError } from "../observability/tracing.ts";
import { DecisionError } from "../orchestration/review-runner.ts";
import { BusyError } from "../services/review-dispatcher.ts";
import { ConflictError, NotFoundError } from "../services/review-service.ts";

export class RequestError extends Error {}

interface Problem {
  status: number;
  code: string;
  message: string;
  details?: string[];
}

const CONNECTION_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "57P01", "57P03", "53300"]);

function databaseIsDown(error: unknown): boolean {
  for (let current = error; current instanceof Error; current = current.cause) {
    if (CONNECTION_CODES.has(String((current as { code?: unknown }).code))) return true;
    if (/timeout exceeded when trying to connect|Connection terminated/i.test(current.message)) return true;
  }
  return false;
}

/** Turns any error into a safe answer. Unknown errors never show their message to the caller. */
function toProblem(error: unknown): Problem {
  if (error instanceof ZodError)
    return { status: 400, code: "INVALID_REQUEST", message: "Some of the data is not valid.", details: error.issues.slice(0, 10).map((i) => `${i.path.join(".") || "body"}: ${i.message}`) };
  if (error instanceof RequestError) return { status: 400, code: "INVALID_REQUEST", message: error.message };
  if (error instanceof NotFoundError) return { status: 404, code: "NOT_FOUND", message: error.message };
  if (error instanceof ConflictError) return { status: 409, code: "CONFLICT", message: error.message };
  if (error instanceof DecisionError) return { status: 409, code: "DECISION_NOT_ACCEPTED", message: error.message };
  if (error instanceof BusyError) return { status: 503, code: "BUSY", message: error.message };
  if (databaseIsDown(error)) return { status: 503, code: "DATABASE_UNAVAILABLE", message: "The database is not available. Try again in a moment." };
  const type = (error as { type?: unknown } | null)?.type;
  if (type === "entity.parse.failed") return { status: 400, code: "INVALID_JSON", message: "The request body is not valid JSON." };
  if (type === "entity.too.large") return { status: 413, code: "TOO_LARGE", message: "The request body is too large." };
  return { status: 500, code: "INTERNAL", message: "Something went wrong on the server." };
}

export const requestLog = (logger: Logger): RequestHandler => (req, res, next) => {
  const started = performance.now();
  res.locals["requestId"] = randomUUID();
  res.setHeader("x-request-id", res.locals["requestId"]);
  res.on("finish", () => {
    if (req.path.startsWith("/api")) logger.info({ requestId: res.locals["requestId"], method: req.method, path: req.path, status: res.statusCode, ms: Math.round(performance.now() - started) }, "request");
  });
  next();
};

export const errorHandler = (logger: Logger): ErrorRequestHandler => (error: unknown, req, res, next) => {
  if (res.headersSent) return next(error);
  const { status, ...problem } = toProblem(error);
  const requestId = String(res.locals["requestId"]);
  // Only the first line, because database errors can repeat the data that was sent.
  if (status >= 500) logger.error({ requestId, code: problem.code, reason: error instanceof Error ? error.message.split("\n")[0]?.slice(0, 200) : "unknown" }, "request failed");
  // "Busy" is normal protection. Everything else in this range is a fault worth looking at.
  if (status >= 500 && problem.code !== "BUSY") reportError("Request failed", error, { request_id: requestId, method: req.method, path: req.path, code: problem.code });
  if (status === 503) res.setHeader("retry-after", "5");
  res.status(status).json({ error: { ...problem, requestId } } satisfies ApiError);
};
