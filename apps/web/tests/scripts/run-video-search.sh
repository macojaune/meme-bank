#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
fixture_dir=$(mktemp -d)
container=
cleanup() {
  if [[ -n "$container" ]]; then docker stop --timeout 2 "$container" >/dev/null || true; fi
  rm -rf "$fixture_dir"
}
trap cleanup EXIT

database=memebank_search_fixture
password=$(node -p "require('node:crypto').randomUUID()")
container=$(docker run --rm -d --name "memebank-search-${fixture_dir##*.}" \
  -p 127.0.0.1:46355:5432 --tmpfs /var/lib/postgresql/data:rw,size=512m \
  -e POSTGRES_DB="$database" -e POSTGRES_USER="$database" -e POSTGRES_PASSWORD="$password" \
  timescale/timescaledb:latest-pg16)
for attempt in {1..30}; do
  if docker exec "$container" pg_isready -q -h 127.0.0.1 -U "$database" -d "$database"; then break; fi
  sleep 1
done
docker exec "$container" pg_isready -h 127.0.0.1 -U "$database" -d "$database"

env -i HOME="$HOME" PATH="$PATH" ENV_PATH="$fixture_dir" NODE_ENV=test \
  HOST=127.0.0.1 PORT=46358 APP_KEY=search-fixture-key-0123456789abcdef LOG_LEVEL=warn \
  SESSION_DRIVER=cookie DB_HOST=127.0.0.1 DB_PORT=46355 DB_DATABASE="$database" \
  DB_USER="$database" DB_PASSWORD="$password" REDIS_HOST=127.0.0.1 REDIS_PORT=46356 \
  MEMEBANK_SEARCH_TESTS=1 node ace test functional --files=video_search.spec.ts
