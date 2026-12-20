ALTER TABLE `telegram_links` ADD `reminder_time` text;--> statement-breakpoint
ALTER TABLE `telegram_links` ADD `reminder_time_zone` text DEFAULT 'UTC' NOT NULL;--> statement-breakpoint
ALTER TABLE `telegram_links` ADD `last_reminder_date` text;