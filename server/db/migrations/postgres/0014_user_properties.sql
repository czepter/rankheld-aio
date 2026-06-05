CREATE TABLE IF NOT EXISTS "user_properties" (
  "user_id" text NOT NULL,
  "key" text NOT NULL,
  "value" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "user_properties_user_id_key_pk" PRIMARY KEY ("user_id", "key"),
  CONSTRAINT "user_properties_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_properties_user_id_idx" ON "user_properties" ("user_id");
