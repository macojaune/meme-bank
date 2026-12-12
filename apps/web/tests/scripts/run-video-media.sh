#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
directory=$(mktemp -d)
containers=()
cleanup() {
  for id in "${containers[@]}"; do docker stop --time 2 "$id" >/dev/null || true; done
  rm -rf "$directory"
}
trap cleanup EXIT
prefix="media-qa-${directory##*.}"
db_password='media-fixture-db-password'
access='media-fixture-access'
secret='media-fixture-secret'
containers+=("$(docker run --rm -d --name "$prefix-pg" -p 127.0.0.1:46385:5432 \
  --tmpfs /var/lib/postgresql/data:rw,size=512m \
  -e POSTGRES_DB=memebank_agent_fixture -e POSTGRES_USER=memebank_fixture \
  -e POSTGRES_PASSWORD="$db_password" timescale/timescaledb:latest-pg16)")
containers+=("$(docker run --rm -d --name "$prefix-redis" -p 127.0.0.1:46386:6379 \
  redis:7-alpine redis-server --save "" --appendonly no)")
containers+=("$(docker run --rm -d --name "$prefix-minio" -p 127.0.0.1:46387:9000 \
  --tmpfs /data:rw,size=256m,mode=1777 -e MINIO_ROOT_USER="$access" -e MINIO_ROOT_PASSWORD="$secret" \
  --entrypoint /opt/bitnami/minio/bin/minio \
  bitnamilegacy/minio@sha256:451fe6858cb770cc9d0e77ba811ce287420f781c7c1b806a386f6896471a349c server /data)")

ready=false
for attempt in {1..30}; do
  if docker exec "${containers[0]}" pg_isready -q -h 127.0.0.1 -U memebank_fixture -d memebank_agent_fixture \
    && docker exec "${containers[1]}" redis-cli ping | grep -qx PONG \
    && curl -fsS http://127.0.0.1:46387/minio/health/live >/dev/null; then
    ready=true
    break
  fi
  sleep 1
done
test "$ready" = true || { echo 'Disposable services unavailable.' >&2; exit 1; }

ffmpeg -loglevel error -f lavfi -i color=red:size=90x160:rate=25:duration=4 \
  -f lavfi -i sine=frequency=440:duration=4 -c:v libx264 -pix_fmt yuv420p -c:a aac \
  -movflags +faststart "$directory/source.mp4"
# Optional local speech fixture. Neither credentials nor production storage are inherited.
env -i HOME="$HOME" PATH="$PATH" ENV_PATH="$directory" NODE_ENV=test \
  HOST=127.0.0.1 PORT=46388 APP_KEY=media-fixture-key-0123456789abcdef LOG_LEVEL=warn \
  SESSION_DRIVER=cookie DB_HOST=127.0.0.1 DB_PORT=46385 DB_DATABASE=memebank_agent_fixture \
  DB_USER=memebank_fixture DB_PASSWORD="$db_password" REDIS_HOST=127.0.0.1 REDIS_PORT=46386 \
  MINIO_ENDPOINT=http://127.0.0.1:46387 MINIO_ACCESS_KEY="$access" MINIO_SECRET_KEY="$secret" \
  MINIO_BUCKET=memebank-agent-fixture MINIO_PRIVATE_BUCKET=memebank-agent-fixture-private \
  MEMEBANK_AGENT_VIDEO_TESTS=1 MEMEBANK_AGENT_VIDEO_TEST_FILE="$directory/source.mp4" \
  MEMEBANK_MEDIA_TESTS=1 MEMEBANK_SPEECH_FILE="${MEMEBANK_SPEECH_FILE:-}" \
  WHISPER_CLI_PATH="${WHISPER_CLI_PATH:-/usr/local/bin/whisper-cli}" \
  WHISPER_MODEL_PATH="${WHISPER_MODEL_PATH:-/models/ggml-base.bin}" \
  node ace test functional --files=agent_video_import.spec.ts
