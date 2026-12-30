ALTER TABLE "runs" ADD COLUMN "resume_state" text;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "resume_step_id" text;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "resume_step_index" integer;