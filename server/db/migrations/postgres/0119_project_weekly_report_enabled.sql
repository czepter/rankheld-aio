-- Weekly ranking report switch per project (RANKH-150). The report goes to the
-- project's owner, who can switch only this mail off; ranking alerts and all
-- other mails go on. On by default, so nothing changes until somebody does.
-- Non-destructive and re-runnable.
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "weekly_report_enabled" boolean DEFAULT true NOT NULL;
