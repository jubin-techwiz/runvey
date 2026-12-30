CREATE TABLE "workflow_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"workflow_id" text NOT NULL,
	"version" integer NOT NULL,
	"content" jsonb NOT NULL,
	"change" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workflows" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_versions" ADD CONSTRAINT "workflow_versions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_versions" ADD CONSTRAINT "workflow_versions_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_versions_workflow_version" ON "workflow_versions" USING btree ("workflow_id","version");--> statement-breakpoint
CREATE INDEX "workflow_versions_newest" ON "workflow_versions" USING btree ("workflow_id","version" desc);--> statement-breakpoint
-- Workflows saved before history was kept: their current content is version 1, with no author.
INSERT INTO "workflow_versions" ("id", "workspace_id", "workflow_id", "version", "content", "change", "created_at")
SELECT gen_random_uuid()::text, "workspace_id", "id", 1,
  jsonb_build_object(
    'name', "name",
    'description', "description",
    'tags', to_jsonb("tags"),
    'environmentId', "environment_id",
    'variables', "variables",
    'steps', "steps"
  ),
  NULL, "updated_at"
FROM "workflows";
