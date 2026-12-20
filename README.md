# Pravah

Measure habit progress in effortlessly.

## Tools used

- React JS
- Tanstack Router
- Zustand for state management
- Hono JS
- Drizzle ORM
- SQLite

## Features

- Track multiple habits with minimal efforts
- Goal based heatmap to show consistency
- User groups to work on habits with accountability
- View and log habits in a private Telegram chat

## Telegram

In Pravah, go to **Profile → Telegram → Connect Telegram**, then tap **Start**
in the bot chat within five minutes.

Once connected, use **Profile → Telegram → Daily habit reminder** to enable a
reminder, choose a time, and save. The schedule uses the displayed time zone,
which defaults to your device's time zone when you enable reminders. The Worker
checks hourly at :30 UTC (on the hour in India). Delivery is at the first
check at or after your chosen time. The bot
only reminds you if an active habit with a goal still needs a log for the
current UTC day. Turn reminders off in your profile; disconnecting also clears
the schedule.

| Command | What it does |
| --- | --- |
| `/habits` | List your active habits, their IDs, and their configured goal levels. |
| `/log` | Pick a habit and goal level, then tap **Save**. The picker expires after five minutes. |
| `/log <habit-id> <A\|B\|C>` | Log a goal level directly (for example, `/log 12 B`). |
| `/status` | See which active habits you've logged today (UTC). |
| `/unlink` | Disconnect Telegram. You can also disconnect from your Pravah profile. |
| `/help` | Show the available commands. |

Telegram uses UTC and writes to the same habit history as the web app. Logging the same habit twice for the same date leaves the original entry in place.

## Development

- See [backend configuration](AGENTS.md#backend-configuration) for Wrangler, local environment files, and Cloudflare secrets.
- Deploy backend: `pnpm run deploy`

### Telegram setup

1. Apply the database migrations, including [Telegram linking](backend/src/db/migrations/0002_telegram.sql) and [reminders](backend/src/db/migrations/0003_telegram_reminders.sql), to the backend's database.
2. Configure `TELEGRAM_BOT_USERNAME` (without `@`) and set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` as Worker secrets. Set `TELEGRAM_LINKING_ENABLED=false` to disable new links without disconnecting existing accounts.
3. Copy the cron triggers from `backend/wrangler.toml.example` into the deployment's `backend/wrangler.toml`, keeping both the cleanup and reminder triggers. Deploy the Worker, then register `https://<worker-host>/telegram/webhook` with Telegram's [`setWebhook`](https://core.telegram.org/bots/api/methods/setwebhook). Use the same webhook secret as `secret_token` and set `allowed_updates` to `["message", "callback_query"]` so both commands and picker buttons work.

