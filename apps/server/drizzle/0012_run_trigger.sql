ALTER TABLE "runs" ADD COLUMN "trigger_ref_id" text;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "trigger_name" text;--> statement-breakpoint
CREATE INDEX "runs_trigger_ref" ON "runs" USING btree ("workspace_id","trigger_ref_id","created_at" DESC NULLS LAST);