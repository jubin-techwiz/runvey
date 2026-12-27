CREATE TABLE "api_definitions" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"source_id" text NOT NULL,
	"tag" text NOT NULL,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"operation_id" text,
	"summary" text,
	"description" text,
	"parameters" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"request_body" jsonb,
	"responses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"edited" boolean DEFAULT false NOT NULL,
	"spec_fingerprint" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_sources" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"origin" text NOT NULL,
	"location" text,
	"spec_version" text NOT NULL,
	"api_count" integer DEFAULT 0 NOT NULL,
	"raw_hash" text NOT NULL,
	"service_base_url" text,
	"detected_base_url" text,
	"detected_auth" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source_variables" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source_default_headers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_definitions" ADD CONSTRAINT "api_definitions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_definitions" ADD CONSTRAINT "api_definitions_source_id_api_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."api_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_sources" ADD CONSTRAINT "api_sources_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_definitions_workspace_id" ON "api_definitions" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "api_definitions_source_fingerprint" ON "api_definitions" USING btree ("source_id","spec_fingerprint");--> statement-breakpoint
CREATE INDEX "api_sources_workspace_id" ON "api_sources" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "api_sources_workspace_url" ON "api_sources" USING btree ("workspace_id","location") WHERE "api_sources"."origin" = 'url';