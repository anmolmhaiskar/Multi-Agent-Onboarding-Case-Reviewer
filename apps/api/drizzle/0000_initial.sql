CREATE TYPE "public"."review_status" AS ENUM('queued', 'running', 'awaiting_approval', 'completed', 'expired', 'failed');--> statement-breakpoint
CREATE TYPE "public"."step_name" AS ENUM('coded_checks', 'supervisor_briefing', 'document', 'identity', 'risk', 'supervisor_review', 'recommendation', 'policy');--> statement-breakpoint
CREATE TABLE "actions" (
	"review_id" uuid PRIMARY KEY NOT NULL,
	"outcome" jsonb NOT NULL,
	"performed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approval_decisions" (
	"review_id" uuid PRIMARY KEY NOT NULL,
	"decision" text NOT NULL,
	"comment" text,
	"reviewer" text NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cases" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "review_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "review_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"review_id" uuid NOT NULL,
	"type" text NOT NULL,
	"actor" text NOT NULL,
	"message" text NOT NULL,
	"duration_ms" integer,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "review_steps" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "review_steps_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"review_id" uuid NOT NULL,
	"step" "step_name" NOT NULL,
	"status" text NOT NULL,
	"prompt_version" text,
	"started_at" timestamp with time zone NOT NULL,
	"duration_ms" integer NOT NULL,
	"attempts" jsonb NOT NULL,
	"output" jsonb,
	"error" jsonb
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"case_id" text NOT NULL,
	"case_snapshot" jsonb NOT NULL,
	"mode" text NOT NULL,
	"status" "review_status" DEFAULT 'queued' NOT NULL,
	"recommendation" jsonb,
	"policy_outcome" jsonb,
	"outcome" jsonb,
	"approval_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_review_id_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."reviews"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_decisions" ADD CONSTRAINT "approval_decisions_review_id_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."reviews"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_events" ADD CONSTRAINT "review_events_review_id_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."reviews"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_steps" ADD CONSTRAINT "review_steps_review_id_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."reviews"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_events_review" ON "review_events" USING btree ("review_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "review_steps_one_per_step" ON "review_steps" USING btree ("review_id","step");--> statement-breakpoint
CREATE UNIQUE INDEX "reviews_one_active_per_case" ON "reviews" USING btree ("case_id") WHERE "reviews"."status" in ('queued', 'running', 'awaiting_approval');--> statement-breakpoint
CREATE INDEX "reviews_status" ON "reviews" USING btree ("status");