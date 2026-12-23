CREATE TABLE `agent_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`request_key` text NOT NULL,
	`input_fingerprint` text NOT NULL,
	`status` text NOT NULL,
	`checkpoint` text,
	`result` text,
	`version` integer DEFAULT 0 NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`step_count` integer DEFAULT 0 NOT NULL,
	`due_at` integer NOT NULL,
	`lease_until` integer,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `agent_runs_expiry_idx` ON `agent_runs` (`expires_at`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `agent_runs_owner_request_unique` ON `agent_runs` (`user_id`,`request_key`);--> statement-breakpoint
CREATE TABLE `agent_steps` (
	`run_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`event` text NOT NULL,
	PRIMARY KEY(`run_id`, `sequence`),
	FOREIGN KEY (`run_id`) REFERENCES `agent_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
