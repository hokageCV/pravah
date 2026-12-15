CREATE TABLE `telegram_link_tokens` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_link_tokens_tokenHash_unique` ON `telegram_link_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `telegram_link_tokens_expiry_idx` ON `telegram_link_tokens` (`expires_at`);--> statement-breakpoint
CREATE TABLE `telegram_links` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`telegram_user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_links_telegramUserId_unique` ON `telegram_links` (`telegram_user_id`);--> statement-breakpoint
CREATE TABLE `telegram_rate_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`window_start` integer NOT NULL,
	`count` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `telegram_rate_limits_window_idx` ON `telegram_rate_limits` (`window_start`);--> statement-breakpoint
CREATE TABLE `telegram_updates` (
	`update_id` integer PRIMARY KEY NOT NULL,
	`processed_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `telegram_updates_processed_idx` ON `telegram_updates` (`processed_at`);