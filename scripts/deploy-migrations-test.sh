#!/usr/bin/env bash
# Run the same steps as CI "Deploy migrations (test)" so you can test
# migration repair + db push locally before pushing to develop.
#
# Requires: Supabase CLI (npm install -g supabase or npx supabase).
# Env (set these or use a .env.ci that you do not commit):
#   SUPABASE_ACCESS_TOKEN  — Supabase personal access token
#   SUPABASE_PROJECT_ID   — test project ref (develop branch)
#   SUPABASE_DB_PASSWORD — test database password
#
# Usage: from repo root, run:
#   npm run migrations:push-test
# or:
#   ./scripts/deploy-migrations-test.sh

set -e
cd "$(dirname "$0")/.."

# Load local CI env if present (copy .env.ci.example to .env.ci and fill in values).
if [ -f .env.ci ]; then
  set -a
  source .env.ci
  set +a
fi

if [ -z "$SUPABASE_PROJECT_ID" ] || [ -z "$SUPABASE_ACCESS_TOKEN" ]; then
  echo "Missing env: set SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_ID (and SUPABASE_DB_PASSWORD if needed)." >&2
  echo "Option 1: copy .env.ci.example to .env.ci and fill in values (do not commit .env.ci)." >&2
  echo "Option 2: export the vars in your shell. See docs/SUPABASE_ENVIRONMENTS.md." >&2
  exit 1
fi

# Use npx so Supabase CLI works without a global install (CI uses setup-cli action).
SUPABASE_CMD="${SUPABASE_CMD:-npx supabase}"

echo "Linking to project $SUPABASE_PROJECT_ID..."
$SUPABASE_CMD link --project-ref "$SUPABASE_PROJECT_ID"

# Repair (one-time only): marking timestamp versions as reverted runs on every invoke and causes
# db push to re-apply migrations. Do not run by default. If you need a one-time repair, set
# RUN_REPAIR=1. See docs/SUPABASE_MIGRATION_REPAIR_*.sql and docs/MIGRATION_HISTORY_RENAME_UPDATE.md.
if [ -n "${RUN_REPAIR:-}" ]; then
  echo "Repairing migration history (orphan timestamp versions)..."
  $SUPABASE_CMD migration repair --status reverted \
    20260129124623 20260130171402 20260130172239 20260130172450 20260130172638 \
    20260130172731 20260130172825 20260130173100 20260130173842 20260130174049 \
    20260209101944 20260210105436 20260210122211 20260210123346 20260212204917 \
    20260213115207 20260213120006 20260213120018 20260213120050 20260213120442 \
    20260215105421 20260216170057 20260216172313 20260216172522 20260216173024 \
    20260216173040 20260216173223 20260217131925 20260217131943 20260217134655 || true
fi

echo "Pushing migrations..."
$SUPABASE_CMD link --project-ref "$SUPABASE_PROJECT_ID"
# --include-all applies pending files when history order differs from remote (e.g. new migration
# timestamp sorts before an already-applied migration on test). See Supabase CLI db push docs.
$SUPABASE_CMD db push --yes --include-all

echo "Done. Test Supabase migrations are in sync."
