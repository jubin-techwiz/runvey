CREATE TABLE "environment_api_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"environment_id" text NOT NULL,
	"source_id" text NOT NULL,
	"base_url" text DEFAULT '' NOT NULL,
	"variables" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"default_headers" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "environments" ADD COLUMN "web_apps" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "environment_api_settings" ADD CONSTRAINT "environment_api_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "environment_api_settings" ADD CONSTRAINT "environment_api_settings_environment_id_environments_id_fk" FOREIGN KEY ("environment_id") REFERENCES "public"."environments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "environment_api_settings" ADD CONSTRAINT "environment_api_settings_source_id_api_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."api_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "environment_api_settings_environment_source" ON "environment_api_settings" USING btree ("environment_id","source_id");--> statement-breakpoint
CREATE INDEX "environment_api_settings_source_id" ON "environment_api_settings" USING btree ("source_id");