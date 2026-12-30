# Pravah — Agent Guidelines

## Stack
- **Frontend:** React 19 + Vite + TanStack Router + Zustand + Tailwind CSS 4
- **Backend:** Hono + Drizzle ORM + SQLite (Cloudflare Workers)
- **Package manager:** pnpm

## Commands

**Frontend:** `pnpm dev` (port 3001), `pnpm build`, `pnpm lint`, `pnpm format`, `pnpm typecheck`
**Backend:** `pnpm dev` (wrangler), `pnpm run deploy`, `pnpm lint`, `pnpm format`

## Deployment

- **Database:** If the release needs a schema change, verify the production database URL and credentials before running `pnpm exec drizzle-kit migrate` from `backend/`. The local `.env` may target development. Apply backward-compatible migrations before deploying code that depends on them.
- **Backend:** From `backend/`, run `pnpm run deploy` to deploy the Cloudflare Worker. Use `run` because `pnpm deploy` invokes a built-in pnpm command. Check the production settings in `wrangler.toml` first and verify the Worker version and cron triggers in the deploy output.
- **Frontend:** Push to `main` (`git push origin main`) to trigger automatic deployment. For changes that depend on a new API, deploy the backend first. Verify the live app after the frontend build finishes.

### Verify the deployed revision

Record the full commit SHA (`git rev-parse HEAD`) before deploying each service. Deploy the Worker from a clean backend checkout: its revision identifies the commit and cannot account for uncommitted changes.

After deployment, check the production origin of each service you released:

```sh
curl -sSI "$BACKEND_ORIGIN/"
curl -sSI "$FRONTEND_ORIGIN/up"
```

Require HTTP 200 and an `X-Revision` header matching that service's expected full SHA. Header names are case-insensitive. Retry briefly while the rollout finishes. If the header stays missing or mismatched, report the deployment as unverified. The services can run different commits. Continue with the usual live checks once the revision matches.

## Backend configuration

- `backend/wrangler.toml` configures the Worker: its entry point, compatibility flags, cron triggers, and non-secret runtime variables under `[vars]` (`[env.dev.vars]` for `pnpm dev`). This file is gitignored; `backend/wrangler.toml.example` is the tracked template. Updating the local file does not change a Git-triggered deployment.
- `backend/.env` is for local Node tooling such as Drizzle. Load or export its values before running the CLI: `drizzle.config.ts` reads `process.env` through `src/env-runtime.ts`. A local `.env` is not uploaded to Cloudflare.
- For local Worker secrets, use the gitignored `backend/.dev.vars`. Plain `pnpm run deploy` keeps existing Cloudflare secrets and does not upload local secret files. To add secrets from the CLI, run `pnpm exec wrangler secret put NAME` or deploy with `pnpm run deploy --secrets-file <private-file>` from `backend/`. Use `pnpm run deploy` explicitly to select the project script rather than pnpm's built-in `deploy` command. Pass a file containing only the intended Worker secrets and keep it out of Git. You can also set variables and secrets in the Cloudflare dashboard.
- Telegram's `setWebhook` registration must allow both `message` (slash commands) and `callback_query` (inline buttons). Deploy the Worker before changing this setting.

## Conventions

- **Biome** (v2.0.6): single quotes, 2 spaces, run `pnpm lint && pnpm format` before commit
- **TypeScript:** strict mode, explicit return types helpful
- **Imports:** `@/` alias for source root, order: external → internal → utils
- **Naming:** files kebab-case, components PascalCase, functions camelCase, DB snake_case
- **API:** routes in `*.routes.ts`, controllers in `*.controllers.ts`, group in `modules/`

## Error Handling

```typescript
try {
  // operation
} catch (error) {
  return c.json(
    { error: error instanceof Error ? error.message : 'Fallback message' },
    HttpStatusCodes.INTERNAL_SERVER_ERROR
  );
}
```
Always check `error instanceof Error`. Use `stoker/http-status-codes` for HTTP codes.

## Key Paths
- Schema: `backend/src/db/schema.ts`
- Routes: `backend/src/modules/*/`
- Components: `frontend/src/components/`
- Migrations: `pnpm drizzle-kit migrate`

## Code Navigation & File Reading

**Primary principle: minimize context consumption.** Read outlines first, then targeted sections. Be surgical.

### Tool Hierarchy
| Need | Primary Tool | Approach |
|------|--------------|----------|
| Directory overview | grepika | `toc` |
| Find code (NL/regex) | grepika | `search` (requires index) |
| File structure | grepika | `outline` → `get` with line range |
| Symbol definitions | tilth | `search` — definition-first |
| What calls X? | tilth | `search kind:callers` |

### Quick Decision
- "Find files about X topic" → **grepika** (NL search)
- "Where is Y defined?" → **tilth** (structural)
- "What calls Z?" → **tilth** (callers)
- Regex/text pattern → **grepika** (grep mode)

## Notes
- Edge runtime (Cloudflare Workers)
- Sentry + PostHog integrated (no setup needed)
- No test framework (Vitest optional)
