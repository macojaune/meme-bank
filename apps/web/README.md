# MemeBank

MemeBank is an AdonisJS + Inertia application for collecting and operating a Caribbean meme video archive.

Core product flows:

- upload short videos
- auto-transcribe them
- let the community correct transcriptions
- tag videos with people/entities
- search the archive
- award points for uploads, corrections, downloads, and milestones

## Stack

- Backend: AdonisJS 6, Lucid ORM, VineJS, Inertia
- Frontend: React 19, Tailwind CSS 4
- Database: PostgreSQL with `pgvector`
- Queueing: BullMQ on Redis
- Object storage: MinIO / S3-compatible bucket
- AI processing:
  - transcription via `whisper.cpp` by default
  - optional embeddings via Ollama (disabled by default)
- Realtime: Adonis Transmit for points toasts

## Repository Map

- `start/routes.ts`: web and API route definitions
- `app/controllers`: auth, videos, search, persons, transcriptions, leaderboard, processing status
- `app/jobs`: background workers for transcription, embeddings, thumbnails, dead-letter logging
- `app/services/queue_service.ts`: BullMQ queue and worker wiring
- `app/services/ai`: AI provider selection and implementations
- `start/events.ts`: points and notification event wiring
- `commands`: custom operator commands for workers, thumbnails, and MinIO policy setup
- `database/migrations`: schema, `uuid-ossp`, and `pgvector` setup

## Product Behavior

### Main user experience

- `/`: public launch landing with a searchable preview of the latest published videos
- `POST /waitlist`: Brevo beta-list signup and transactional welcome email
- `/health`: deployment health check
- `/login`, `/register`, `/forgot-password`, `/reset-password`: auth flows
- `/dashboard`: authenticated user stats and owned content
- `/gallery`: authenticated gallery mixing published videos with the current user's unpublished videos
- `/upload`: authenticated upload page

### Content workflow

1. The web form stores the original in `spaces`. CLI uploads and rendered remixes use the private `agentSpaces` disk.
2. All three paths queue `videoProcessing` after the database commit. It measures the duration and generates a private JPEG independently of transcription and publication.
3. The web form and remixes also queue `transcription`. Only the web form auto-publishes on nonempty speech. It then requests an embedding if enabled. CLI imports keep their optional supplied transcript.
4. A remix starts private with its own title, no inherited description, people or categories, and a link to its immediate source. The worker uses wholly contained segments aligned with the current source text, rebased to the clip. When the cut splits a segment or the alignment is missing, it runs local Whisper on the rendered audio. Silence yields an editable empty revision.
5. Search reads the current revision, including manual corrections. Only the owner can publish a draft.

### Points system

Event listeners in [`start/events.ts`](start/events.ts) drive the points ledger:

- upload: 20 points
- first upload bonus: 10 points
- download: 5 points
- transcription correction: 10 points
- view milestones: 100/500/1000/10000 views grant escalating rewards

Points-earned events are broadcast over Transmit for per-user toast notifications.

## CLI video import

See [llm.txt](../../llm.txt) for client installation, upload tokens and examples. The
web form keeps its existing automatic transcription workflow. CLI imports use
the same file validation and upload event, with an optional imported transcript
and publication on explicit request. The CLI sends the original bytes, and
its uploads are available without background processing.

Configure a private object bucket for CLI imports. With R2, set
`R2_PRIVATE_BUCKET` and credentials that can read/write/delete in that bucket
(`R2_PRIVATE_ACCESS_KEY_ID` and `R2_PRIVATE_SECRET_ACCESS_KEY` if separate).
Leave all public access disabled for this bucket. Local MinIO uses
`MINIO_PRIVATE_BUCKET` (default `memes-agent-private`) and its existing
credentials. The web app authorizes reads of CLI assets, including previously generated thumbnails.
Run `node ace migration:run` and the existing `node ace queue:work all` on the same
release as the web application. Both processes must use the same database,
object storage and Redis.

## Analytics

Umami is loaded once from the shared Edge layout using the MemeBank website ID
`843431ff-54a3-4b20-bcd6-00d495adc690` on `https://analytics.macojaune.com`.
It automatically tracks page visits, including client-side navigation.

Launch funnel events:

- `beta_cta_click`, `preview_click`: include `location` (`header` or `hero`)
- `questionnaire_click`: direct link to Tally, not questionnaire completion
- `macomisyon_click`: Maco’misyon link in the public footer
- `waitlist_submit`, `waitlist_success`, `waitlist_error`: signup attempt and API outcome
- `preview_search`: once per mounted preview, without the search text
- `preview_filter`: selected `region`, with `all` for no territory filter
- `preview_filters_reset`: reset the preview filters
- `preview_video_play`: first play per video per mounted preview, with `video_id`

Member and contribution events:

- `waitlist_success` is the beta signup. `account_activated` follows a successful invitation redemption.
- `search_started`, `search_no_results` cover submitted text searches in Explorer and searches settled for 500 ms in the public preview. Pagination, retries and sorting are excluded.
- `meme_opened` counts viewer openings, including navigation between videos, and first plays in the preview. `meme_shared` counts copied links.
- `meme_added` counts a received upload or a newly rendered remix, including drafts. `meme_commented` counts successful comment creation only.
- `meme_downloaded` follows a completed HTTP download. `zikak_earned` reports the local grant with only its amount and reason, independently of remote delivery. Historical grants are excluded.

The last two events are server-side, anonymous and best-effort. The web and worker
use `PASSWORD_RESET_ORIGIN` to identify the deployed host. They send named events
only, never visits or browser identifiers. Private page titles and member and
playlist IDs are removed from the browser tracker's payload.

No form email, search text, or raw error message is sent in custom events. URL query
strings and fragments are excluded from tracking. Missing or blocked analytics never
interrupts the app. The script is also enabled locally, so localhost checks can appear
in Umami; filter out localhost when reviewing launch traffic.

## Local Development

Run the commands in this section from the repository root.

### Required services

For a working local environment, you need:

- PostgreSQL with the `vector` extension enabled
- Redis
- MinIO or another S3-compatible object store
- `ffmpeg` and `ffprobe`
- `whisper.cpp` binary and model file (`AI_PROVIDER=whispercpp`) to transcribe audio
- optional Ollama for web embeddings

The provided development compose file runs the expected backing services and app containers:

```bash
docker compose -f docker-compose.dev.yml up -d postgres redis minio
```

Optional full-container workflow:

```bash
docker compose -f docker-compose.dev.yml up app workers
```

### App bootstrap

Install dependencies:

```bash
pnpm install
```

Run database migrations:

```bash
node ace migration:run
```

Start the web app:

```bash
pnpm dev
```

Start queue workers in another shell:

```bash
node ace queue:work all
```

The compose setup expects the web app on port `63240`. MinIO is exposed on:

- API: `http://localhost:9000`
- Console: `http://localhost:9001`

Adminer is exposed on `http://localhost:8080`.

### Environment variables

Validated directly by [`start/env.ts`](start/env.ts):

- `NODE_ENV`
- `PORT`
- `APP_KEY`
- `HOST`
- `LOG_LEVEL`
- `SESSION_DRIVER`
- `DB_HOST`
- `DB_PORT`
- `DB_USER`
- `DB_PASSWORD`
- `DB_DATABASE`
- `WAITLIST_TRUSTED_PROXY_HOST` (optional, web only). Set this to the internal hostname or IP of the reverse proxy that replaces `X-Forwarded-For` with its immediate peer. Only that proxy can report a Cloudflare relay, and only [Cloudflare origin ranges](https://www.cloudflare.com/ips/) can supply `CF-Connecting-IP`. Keep the ranges in `app/services/waitlist_ip.ts` in sync. Without this setting the five-attempt, fifteen-minute quota uses the socket address.
- `EMBEDDINGS_ENABLED` (optional, defaults to `false`). Only the exact string `true` enables [embedding jobs](#embedding).

Additional variables are used by config and jobs even though they are not validated in `start/env.ts`:

- `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_DB`, `REDIS_PREFIX`
- `DRIVE_DISK`
- `MINIO_ENDPOINT`, `MINIO_PUBLIC_URL`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, `MINIO_BUCKET`, `MINIO_REGION`
- `AI_PROVIDER`
- `WHISPER_MODEL_PATH`, `WHISPER_CLI_PATH`
- `OLLAMA_URL`, `OLLAMA_TRANSCRIPTION_MODEL`, `OLLAMA_EMBEDDING_MODEL`
- `OPENAI_API_KEY`, `OPENAI_TRANSCRIPTION_MODEL`, `OPENAI_EMBEDDING_MODEL`
- `BREVO_API_KEY`: server-only key for waitlist contact sync and welcome delivery
- `BREVO_BETA_LIST_ID`: explicitly verified beta tester list ID in the account behind the API key
- `BREVO_WELCOME_TEMPLATE_ID`: explicitly verified active welcome template ID in that same account
- `BREVO_RESET_SENDER_EMAIL`: active sender in the Brevo account used for password reset emails
- `PASSWORD_RESET_ORIGIN`: public HTTPS origin for password reset links, without a trailing slash
- `users.is_admin` defaults to false. An administrator can review reports, create categories and edit or delete published videos, including those without an owner. Other members' drafts stay private. Deleting a source preserves completed remixes and detaches their parent link. The narrower `can_review_reports` flag grants report review only.
- `VIDEO_METADATA_EDITOR_ID`: optional account UUID allowed to edit published video details and create categories. Video owners can edit their own details and select existing categories.

There are no default destination IDs. Missing, non-positive or non-integer IDs disable signup
with HTTP 503 before any provider call; non-numeric environment values fail startup validation.
Before configuring a deployment, read the account identity,
list name and template content using that deployment's key. Numeric IDs are account-specific.
On 25 October 2026, `memebank-web-dev` used the `marvinl.com` account (`hello@marvinl.com`),
list `10` named `Bêta testeurs MemeBank`, and active template `14` named
`MemeBank : bienvenue bêta`. Its existing configuration is correct. The historical list
`20` now belongs to another audience in that account; do not copy it from old launch notes.
These observations document that deployment, not defaults for other accounts.

The welcome email links to the published beta questionnaire at
[`https://tally.so/r/0QWer6`](https://tally.so/r/0QWer6). Keep the Brevo API key server-side and
inject it through the deployment environment; never expose it through a `VITE_` variable.

## Operator Commands

Verified via `node ace list`:

- `node ace queue:work all`
- `node ace queue:work transcription`
- `node ace queue:work embedding`
- `node ace queue:work videoProcessing`
- `node ace queue:work deadLetter`
- `node ace media:backfill [videoId] [--dry-run | --apply] [--include-private]`
- `node ace thumbnails:generate-missing [videoId]`
- `node ace thumbnails:regenerate-all [videoId] [--delete-old]`
- `node ace minio:setup-policy`

## HTTP Surface

### Preview and member API

The landing page includes up to six published videos. Its media and thumbnails use `/preview/:id/media` and `/preview/:id/thumbnail`. Both routes check the current preview on each request.

Routes under `/api/v1` require a signed-in member. Raycast can also use a scoped read token for `GET /search` and `GET /videos/:id/media` or `/thumbnail`. A read token can access published videos.

- `GET /videos`: paginated published videos and the member's own unpublished videos
- `GET /videos/:id`: video detail
- `GET /videos/:videoId/transcription`
- `GET /videos/:videoId/transcription/history`
- `POST /videos/:videoId/transcription/correct`
- `GET /persons/search`
- `GET /videos/:videoId/persons`
- `POST /videos/:videoId/persons`
- `DELETE /videos/:videoId/persons`
- `GET /search`
- `GET /persons/:personId/videos`
- `GET /leaderboard`
- `GET /leaderboard/me`
- `POST /videos/status`
- `GET /videos/:id/status`
- `POST /videos/:id/like`

### Authenticated web routes

- `POST /logout`
- `GET /dashboard`
- `GET /gallery`
- `GET /upload`
- `GET /videos/stream/:id`
- `POST /videos/upload`
- `GET /videos/:id`
- `POST /videos/:id/publish`
- `GET /videos/:id/url`
- `DELETE /videos/:id`
- `GET /videos/:id/download`

## Background Jobs

### `transcription`

Defined in [`app/jobs/transcription_job.ts`](app/jobs/transcription_job.ts).

- retries up to 3 times with increasing delays
- stores a failed transcription row on terminal failure
- pushes failed work to `deadLetter`
- preserves manual revisions and never publishes remixes or transcribes CLI imports

### `embedding`

Defined in [`app/jobs/embedding_job.ts`](app/jobs/embedding_job.ts).

Set `EMBEDDINGS_ENABLED=true` on both the transcription and embedding workers and restart them
to enable generation via Ollama. With the default `false` or any other value, transcription
queues no embedding and the embedding worker completes pending jobs as skipped without contacting
Ollama. Keep the worker running to drain existing jobs. Publication and SQL search work in either
mode. Generated vectors are not persisted to the database.

### `videoProcessing`

Defined in [`app/jobs/thumbnail_job.ts`](app/jobs/thumbnail_job.ts).

- reads the stored media from its own disk or the bundled seed
- stores the measured duration in whole seconds, rounding to the nearest second with a minimum of one
- respects an absolute `video_remixes.cover_ms` from the editor, including the last frame, or samples several positions to avoid black frames
- uploads and verifies a private JPEG before attaching its key

#### Repairing existing videos

Run these commands from the deployed application directory with the target database and storage configured. They run synchronously, without Redis or a speech provider. The default scope is published videos. Add `--include-private` to include drafts.

```sh
node ace media:backfill --dry-run
node ace media:backfill --apply
node ace media:backfill --dry-run
```

The first pass inventories missing images and nonpositive or unknown durations. Omitting both mode flags also selects the dry run. The final JSON line contains counts and failed video IDs. A storage error other than a missing object is reported as a failure. The command continues with the next video and exits with status 1 on any failure. Fix access or restore the original before retrying `node ace media:backfill <video-id> --apply`. A full retry also skips completed work. Verify zero missing images, zero missing durations and an empty failure list on the final pass. Check authenticated gallery and search results on the target deployment.

For an isolated HTTP, worker and operator test run, use `tests/scripts/run-video-media.sh` with Docker, FFmpeg and the workspace dependencies available. It uses disposable loopback services on ports 46385–46388. To exercise real local Whisper as well, supply absolute `WHISPER_CLI_PATH`, `WHISPER_MODEL_PATH` and `MEMEBANK_SPEECH_FILE` paths. The optional WAV fixture should contain synthetic French speech with the word “pommes” in the first five seconds.

### `deadLetter`

Defined in [`app/jobs/dead_letter_job.ts`](app/jobs/dead_letter_job.ts).

- structured logging sink for exhausted job failures
- no alerting integration yet

## Search and Discovery

Current search behavior is database-backed, not vector-backed:

- title and description search via `ILIKE`
- transcription search via the current transcription text
- region filter
- person/entity filter
- sorting by newest, oldest, views, or likes

`pgvector` infrastructure exists in the schema, but semantic retrieval is not wired into runtime search yet.

## Storage Notes

- uploads are written to the `spaces` disk, not the local disk
- the upload path is `videos/<uuid>.<ext>`
- generated thumbnails use unique `thumbnails/<videoId>-<uuid>.jpg` keys to protect concurrent updates and existing covers
- keep the web and CLI buckets private, including historical objects and thumbnails. Disable anonymous access and public bucket domains at the storage provider. Members read assets through MemeBank. The landing page serves only the six videos in its current preview.

## Known Gaps

- `embedding` jobs do not yet persist vectors into `video_embeddings`.
- some route/controller pairs still redirect rather than returning complete API payloads, especially around direct video detail and signed URL flows.

## Useful Files

- [`start/routes.ts`](start/routes.ts)
- [`app/controllers/video_controller.ts`](app/controllers/video_controller.ts)
- [`app/controllers/search_controller.ts`](app/controllers/search_controller.ts)
- [`app/controllers/transcriptions_controller.ts`](app/controllers/transcriptions_controller.ts)
- [`app/services/queue_service.ts`](app/services/queue_service.ts)
- [`app/jobs/transcription_job.ts`](app/jobs/transcription_job.ts)
- [`app/jobs/thumbnail_job.ts`](app/jobs/thumbnail_job.ts)
- [`docker-compose.dev.yml`](../../docker-compose.dev.yml)

### Invitations à la bêta

La préinscription publique ne donne pas automatiquement accès à l’application. L’émission manuelle, la révocation et la recette du flux d’invitation sont décrites dans [docs/beta-invitations.md](../../docs/beta-invitations.md).
