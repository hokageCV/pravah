CREATE TABLE `telegram_coach_tickets` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`telegram_user_id` text NOT NULL,
	`link_created_at` integer NOT NULL,
	`original_message_id` integer NOT NULL,
	`original_message_date` integer NOT NULL,
	`question_fingerprint` text NOT NULL,
	`disclosure_version` text NOT NULL,
	`offered_habit_ids` text NOT NULL,
	`habit_id` integer,
	`status` text NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `telegram_links`(`user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `telegram_coach_tickets_expiry_idx` ON `telegram_coach_tickets` (`expires_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_coach_tickets_source_unique` ON `telegram_coach_tickets` (`user_id`,`original_message_id`);