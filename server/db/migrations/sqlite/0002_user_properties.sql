CREATE TABLE `user_properties` (
  `user_id` text NOT NULL,
  `key` text NOT NULL,
  `value` text NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  PRIMARY KEY(`user_id`, `key`),
  FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `user_properties_user_id_idx` ON `user_properties` (`user_id`);
