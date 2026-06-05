CREATE TABLE `worker_task_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`cuid` text NOT NULL,
	`created_at` integer NOT NULL,
	`source` text NOT NULL,
	`event_type` text NOT NULL,
	`task_name` text NOT NULL,
	`queue_name` text,
	`job_id` text,
	`cron_expression` text,
	`triggered_by` text,
	`project_id` integer,
	`project_gsc_property_id` integer,
	`page_id` integer,
	`status` text DEFAULT 'pending' NOT NULL,
	`duration_ms` integer,
	`attempts` integer,
	`summary` text,
	`error_message` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `worker_task_events_cuid_unique` ON `worker_task_events` (`cuid`);
--> statement-breakpoint
CREATE INDEX `worker_task_events_created_at_idx` ON `worker_task_events` (`created_at`);
--> statement-breakpoint
CREATE INDEX `worker_task_events_task_created_at_idx` ON `worker_task_events` (`task_name`,`created_at`);
--> statement-breakpoint
CREATE INDEX `worker_task_events_status_created_at_idx` ON `worker_task_events` (`status`,`created_at`);
