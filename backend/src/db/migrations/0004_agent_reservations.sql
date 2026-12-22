CREATE TABLE `agent_reservations` (
	`id` integer PRIMARY KEY NOT NULL,
	`day` text NOT NULL,
	`user_id` integer NOT NULL,
	`reserved_micro_usd` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `agent_reservations_day_user_idx` ON `agent_reservations` (`day`,`user_id`);