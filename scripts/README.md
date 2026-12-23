# Database Restore Scripts

Scripts for safely restoring data across environments. All scripts are **read-only against production** — they use the dedicated `dump_user` PostgreSQL role which has `SELECT`-only privileges. Write access to production is structurally impossible regardless of what commands are run.

## Prerequisites

- Local Supabase running (`supabase start`) for local restores
- `psql` installed (PostgreSQL client tools)
- Supabase CLI installed (`pnpm install` includes it)
- `dump_user` password for production (read-only role — ask the project owner)

## Security Model

Production uses a dedicated **read-only `dump_user` PostgreSQL role**:

- `SELECT` only on `public` and `auth` schemas
- `BYPASSRLS` so dumps capture all rows
- No `INSERT`, `UPDATE`, `DELETE`, `DROP`, or `ALTER` privileges
- Enforced at the PostgreSQL level — not just by trusting the scripts

The `postgres` superuser password **never exists locally**. It lives only in GitHub/Cloudflare secrets and is only used by CI/CD pipelines.

## Scripts

### 1. Restore to Local (`db-restore-local.sh`)

Pull live data into your local Supabase Docker instance for development.

```bash
pnpm db:restore-local \
  --project-id YOUR_PROD_PROJECT_ID \
  --dump-password YOUR_DUMP_USER_PASSWORD
```

If you already have a dump file (`supabase/seed.sql`), skip the dump step:

```bash
pnpm db:restore-local --skip-dump
```

### 2. Restore to Staging (`db-restore-staging.sh`)

Refresh data on an existing staging environment from live. Staging must already have migrations applied (via CI/CD).

```bash
pnpm db:restore-staging \
  --prod-project-id YOUR_PROD_PROJECT_ID \
  --prod-dump-password YOUR_DUMP_USER_PASSWORD \
  --staging-project-id YOUR_STAGING_PROJECT_ID \
  --staging-db-password YOUR_STAGING_DB_PASSWORD
```

### 3. Rebuild Staging (`db-rebuild-staging.sh`)

Full rebuild when the staging Supabase project has been deleted and recreated (e.g. after a 90-day pause). Applies migrations first, then restores data.

```bash
pnpm db:rebuild-staging \
  --prod-project-id YOUR_PROD_PROJECT_ID \
  --prod-dump-password YOUR_DUMP_USER_PASSWORD \
  --staging-project-id YOUR_STAGING_PROJECT_ID \
  --staging-db-password YOUR_STAGING_DB_PASSWORD \
  --staging-pooler-host YOUR_STAGING_POOLER_HOST
```

The staging pooler host can be found in: **Supabase dashboard → Settings → Database → Connection pooling**  
(e.g. `aws-1-eu-west-1.pooler.supabase.com`)

### 4. Simulate a Season (`simulate-season.ts`)

Replaces the target's league data with a generated season, so you can test any
point in the season without real managers' data. It uses the official FPL clubs,
players and fixtures, then generates fantasy teams, transfers and results up to
the gameweek you choose. The same `--seed` always gives the same season.

```bash
pnpm db:simulate-season --target dry-run --through 25          # no database, writes files only
pnpm db:simulate-season --target local --through 25 --teams 45

STAGING_DB_PASSWORD=YOUR_STAGING_DB_PASSWORD pnpm db:simulate-season --target staging \
  --through 25 --teams 45 \
  --staging-project-id YOUR_STAGING_PROJECT_ID \
  --staging-pooler-host YOUR_STAGING_POOLER_HOST \
  --staging-anon-key YOUR_STAGING_ANON_KEY \
  --prod-project-id YOUR_PROD_PROJECT_ID
```

What it writes:

- Clubs, players and all 380 fixtures, with results, entered and verified, up to `--through`.
- `--teams` fantasy teams named `Simulated XI n`, with `@local.test` or `@staging.test` email addresses. Half of them are allowed transfers and make up to two.
- Player statistics for every played fixture, scored with the league rules.
- Weekly team totals, taken from the app's own calculation (`get_drafted_teams_with_player_points_by_gameweek` and `calculateWeeklyStats`), the same way the fixtures page saves a gameweek.
- Settings: the active season, `current_gameweek` set to `--through`, the site and league data open and registration closed.

Cases it always includes: a hat-trick, a brace, a defender with a clean sheet
and a red card (-8), a red card on its own (-10), a goalkeeper goal, a blank and
a double gameweek (from 5 gameweeks) with a goal in each match. It tries up to
100 seeds from `--seed` to find a season with a tied weekly winner. Around 16
gameweeks of results pass the API's 1,000-row cap.

Before saving the weekly totals it checks the app's team points against totals
it worked out on its own, and stops if they differ. Afterwards it checks the
league table and, where the database has it, the `player_season_statistics`
view. Each run saves its data to `.scratch/season-simulation/`.

**It deletes every fantasy team, transfer, transfer request, fixture, player
and score on the target.** For staging it refuses a project ID that matches
production, and asks you to type `simulate-staging` after showing how many teams
it is about to replace. The staging anonymous key is the public one in the
`staging` GitHub environment's `SUPABASE_KEY`.

The `Season simulation` GitHub workflow runs it twice against a local Supabase
in CI whenever the generator, the scoring code or the migrations change.

## Safety Guarantees

- Production is **never written to** — `dump_user` has no write privileges at the PostgreSQL level
- All staging scripts require **explicit typed confirmation** before proceeding
- Staging scripts verify the staging project ID **does not match** production
- No credentials are stored in files — all provided as CLI arguments at runtime
- Scripts clean up any temporary Supabase CLI links after use

## WSL2 Notes

These scripts handle the IPv6 connectivity issues in WSL2 environments:

- **Local restores** use `127.0.0.1` (IPv4) — no issue
- **Production dumps** use the Supabase connection pooler — works around IPv6
- **Staging writes** attempt the connection pooler first, then fall back to direct IPv4 resolution

If staging connectivity fails completely, see `docs/guides/database-restore.md` for the manual SQL Editor fallback method.
