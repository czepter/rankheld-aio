-- Mail switch per project (RANKH-81, stage 3). Every mail about a project goes
-- to its owner; the owner can switch them off for one project. On by default,
-- so nothing changes until somebody does. Non-destructive and re-runnable.
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "mails_enabled" boolean DEFAULT true NOT NULL;
