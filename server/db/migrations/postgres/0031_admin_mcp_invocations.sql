CREATE TABLE IF NOT EXISTS "admin_mcp_invocations" (
  "id" serial PRIMARY KEY NOT NULL,
  "principal" text NOT NULL,
  "session_id" text,
  "tool_name" text NOT NULL,
  "request_id" text NOT NULL,
  "input_hash" text NOT NULL,
  "output_summary" text NOT NULL,
  "status" text NOT NULL,
  "was_confirmed" boolean DEFAULT false NOT NULL,
  "duration_ms" integer,
  "error_message" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "admin_mcp_invocations_tool_created_idx"
  ON "admin_mcp_invocations" ("tool_name", "created_at");
