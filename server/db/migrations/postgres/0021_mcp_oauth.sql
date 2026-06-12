ALTER TABLE "performance_annotations" ADD COLUMN "kind" text DEFAULT 'note' NOT NULL;
--> statement-breakpoint
ALTER TABLE "performance_annotations" ADD COLUMN "status" text;
--> statement-breakpoint
ALTER TABLE "performance_annotations" ADD COLUMN "priority" text;
--> statement-breakpoint
ALTER TABLE "performance_annotations" ADD COLUMN "evidence" jsonb;
--> statement-breakpoint
ALTER TABLE "performance_annotations" ADD COLUMN "created_by_client_id" text;
--> statement-breakpoint
ALTER TABLE "performance_annotations" ADD COLUMN "idempotency_key" text;
--> statement-breakpoint
CREATE TABLE "mcp_oauth_clients" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "cuid" text NOT NULL,
  "client_id" text NOT NULL,
  "client_secret_hash" text,
  "client_name" text NOT NULL,
  "redirect_uris" jsonb NOT NULL,
  "grant_types" text[] NOT NULL,
  "response_types" text[] NOT NULL,
  "scope" text NOT NULL,
  "token_endpoint_auth_method" text DEFAULT 'none' NOT NULL,
  "created_by_user_id" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "revoked_at" timestamp with time zone,
  CONSTRAINT "mcp_oauth_clients_cuid_unique" UNIQUE("cuid"),
  CONSTRAINT "mcp_oauth_clients_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "mcp_oauth_consents" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "client_id" text NOT NULL,
  "user_id" text NOT NULL,
  "resource" text NOT NULL,
  "scope" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "revoked_at" timestamp with time zone,
  CONSTRAINT "mcp_oauth_consents_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "mcp_oauth_authorization_codes" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "code_hash" text NOT NULL,
  "client_id" text NOT NULL,
  "user_id" text NOT NULL,
  "redirect_uri" text NOT NULL,
  "code_challenge" text NOT NULL,
  "code_challenge_method" text NOT NULL,
  "resource" text NOT NULL,
  "scope" text NOT NULL,
  "consent_id" integer,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "mcp_oauth_authorization_codes_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE cascade ON UPDATE no action,
  CONSTRAINT "mcp_oauth_authorization_codes_consent_id_mcp_oauth_consents_id_fk" FOREIGN KEY ("consent_id") REFERENCES "mcp_oauth_consents"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "mcp_oauth_refresh_tokens" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "token_hash" text NOT NULL,
  "family_id" text NOT NULL,
  "client_id" text NOT NULL,
  "user_id" text NOT NULL,
  "resource" text NOT NULL,
  "scope" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "rotated_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "mcp_oauth_refresh_tokens_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "mcp_tool_invocations" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "cuid" text NOT NULL,
  "user_id" text NOT NULL,
  "client_id" text NOT NULL,
  "tool_name" text NOT NULL,
  "project_id" integer,
  "request_id" text NOT NULL,
  "scopes" text[] NOT NULL,
  "status" text NOT NULL,
  "duration_ms" integer,
  "input_hash" text,
  "output_summary" text,
  "error_message" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "mcp_tool_invocations_cuid_unique" UNIQUE("cuid"),
  CONSTRAINT "mcp_tool_invocations_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE cascade ON UPDATE no action,
  CONSTRAINT "mcp_tool_invocations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "mcp_project_contexts" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "cuid" text NOT NULL,
  "project_id" integer NOT NULL,
  "user_id" text NOT NULL,
  "context_key" text NOT NULL,
  "content" text NOT NULL,
  "content_type" text DEFAULT 'text/markdown' NOT NULL,
  "visibility" text DEFAULT 'private' NOT NULL,
  "source_client_id" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "mcp_project_contexts_cuid_unique" UNIQUE("cuid"),
  CONSTRAINT "mcp_project_contexts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade ON UPDATE no action,
  CONSTRAINT "mcp_project_contexts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_oauth_clients_client_id_idx" ON "mcp_oauth_clients" ("client_id");
--> statement-breakpoint
CREATE INDEX "mcp_oauth_consents_client_user_resource_idx" ON "mcp_oauth_consents" ("client_id","user_id","resource");
--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_oauth_consents_active_unique_idx" ON "mcp_oauth_consents" ("client_id","user_id","resource") WHERE "revoked_at" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_oauth_authorization_codes_code_hash_idx" ON "mcp_oauth_authorization_codes" ("code_hash");
--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_oauth_refresh_tokens_token_hash_idx" ON "mcp_oauth_refresh_tokens" ("token_hash");
--> statement-breakpoint
CREATE INDEX "mcp_oauth_refresh_tokens_family_id_idx" ON "mcp_oauth_refresh_tokens" ("family_id");
--> statement-breakpoint
CREATE INDEX "mcp_tool_invocations_user_created_at_idx" ON "mcp_tool_invocations" ("user_id","created_at" DESC);
--> statement-breakpoint
CREATE INDEX "mcp_tool_invocations_client_created_at_idx" ON "mcp_tool_invocations" ("client_id","created_at" DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_project_contexts_project_user_key_idx" ON "mcp_project_contexts" ("project_id","user_id","context_key");
--> statement-breakpoint
CREATE UNIQUE INDEX "performance_annotations_user_project_idempotency_idx" ON "performance_annotations" ("user_id","project_id","idempotency_key");
