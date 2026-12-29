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

1. Apply the database migrations through `0008`, including [Telegram linking](backend/src/db/migrations/0002_telegram.sql), [reminders](backend/src/db/migrations/0003_telegram_reminders.sql), [coach tickets](backend/src/db/migrations/0007_telegram_coach_tickets.sql) and [analysis controls](backend/src/db/migrations/0008_telegram_coach_controls.sql), to the backend's database.
2. Configure `TELEGRAM_BOT_USERNAME` (without `@`) and set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` as Worker secrets. Set `TELEGRAM_LINKING_ENABLED=false` to disable new links without disconnecting existing accounts.
3. Copy the cron triggers from `backend/wrangler.toml.example` into the deployment's `backend/wrangler.toml`, keeping both the cleanup and reminder triggers. Deploy the Worker, then register `https://<worker-host>/telegram/webhook` with Telegram's [`setWebhook`](https://core.telegram.org/bots/api/methods/setwebhook). Use the same webhook secret as `secret_token` and set `allowed_updates` to `["message", "callback_query"]` so both commands and picker buttons work.

### Telegram coach (owner pilot)

**Apply migrations through `0008` before deploying this Worker**, even with
coaching disabled. The `*/15 * * * *` trigger now prunes expired tickets and
agent runs. Verify the target database and foreign keys before migrating.
Existing Telegram webhook update types are sufficient.

Leave `TELEGRAM_COACH_ENABLED='false'` during [pilot preflight](docs/agent-phase-5-7.md#preflight).
To enable the private trial, set `TELEGRAM_COACH_OWNER_USER_ID` to the
approved owner's **Pravah user ID** as a string and `TELEGRAM_COACH_ENABLED='true'`.
The shared agent also requires its own configuration and `AGENT_ENABLED='true'`.
Redeploy after changing Worker variables. To stop only Telegram coaching,
turn its flag off and redeploy. Keep cleanup running.

In the linked private chat, send `/ask How consistent was Reading?` or a
plain question. Choose one active habit if prompted. Review the disclosure
and confirm within five minutes of sending the question. Keep the original
message unchanged: Pravah checks it against a fingerprint on confirmation.
Cancelling before confirmation uses no model budget.

**Retry** can recover a result or continue an interrupted analysis for up to
24 hours after confirmation. Continuing may send the original question to
OpenAI again. If confirmation succeeded but the buttons failed to update,
tap Confirm again to restore the controls. **Delete** removes the saved
Pravah analysis and ticket. Telegram manages the original chat message.
If an edit is in flight, wait a few seconds before trying Delete again.

