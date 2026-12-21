import { deepStrictEqual } from 'node:assert'
import { test } from '@japa/runner'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DateTime } from 'luxon'
import { Job, Queue, QueueEvents, Worker } from 'bullmq'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import Video from '#models/video'
import VideoRemix from '#models/video_remix'
import VideoTranscription, { TranscriptionStatus } from '#models/video_transcription'
import { reserveRemix } from '#services/video_remix'
import { videoDisk } from '#services/video_storage'
import { processRemixJob } from '#jobs/remix_job'
import { processThumbnailJob } from '#jobs/thumbnail_job'
import { processTranscriptionJob } from '#jobs/transcription_job'
import { processEmbeddingJob } from '#jobs/embedding_job'
import queueConfig from '#config/queue'
import aiConfig from '#services/ai/ai_config'
import { getAIServiceFactory, resetAIServiceFactory } from '#services/ai/ai_factory'
import env from '#start/env'
import type { Crop } from '../../shared/remix_crop.js'

type Session = {
  login(email: string): Promise<Response>
  request(
    path: string,
    options?: { post?: boolean; upload?: FormData; inertia?: boolean }
  ): Promise<Response>
}
type Context = {
  owner: User
  otherMember: User
  session(): Session
  runMediaJob(videoId: string): Promise<Video>
}

const connection = queueConfig.connection

function backfill(...flags: string[]) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ['ace', 'media:backfill', ...flags],
    {
      timeout: 60_000,
      encoding: 'utf8',
    }
  )
  const line = stdout.split('\n').find((l) => l.includes('{"mode"'))
  if (!line) throw new Error(stdout + stderr)
  return { status, report: JSON.parse(line.slice(line.indexOf('{'))) }
}

async function makeSource(owner: User, content: Buffer) {
  const filePath = 'videos/' + randomUUID() + '.mp4'
  await videoDisk(false).put(filePath, content)
  return Video.create({
    userId: owner.id,
    filePath,
    isPublished: true,
    title: 'Source de recette',
    uploadDate: DateTime.now(),
    durationSeconds: 0,
    skipAutoTranscription: false,
  })
}

async function createClip(
  source: Video,
  member: User,
  startMs: number,
  endMs: number,
  crop?: Crop
) {
  const reservation = await reserveRemix(member.id, source.id, randomUUID(), {
    title: 'Brouillon indépendant',
    startMs,
    endMs,
    crop,
  })
  if (reservation.kind !== 'reserved') throw new Error('Remix reservation failed')
  const queue = new Queue('remix', { connection })
  try {
    const job = new Job(queue, 'remix', { remixId: reservation.remix.id })
    const rendered = await processRemixJob(job)
    if (!rendered.success) throw new Error('Remix failed')
    const { videoId } = await VideoRemix.findOrFail(reservation.remix.id)
    return await Video.findOrFail(videoId!)
  } finally {
    await queue.close()
  }
}

async function indexClip(video: Video) {
  const queue = new Queue('transcription', { connection })
  const events = new QueueEvents('transcription', { connection })
  const worker = new Worker('transcription', processTranscriptionJob, { connection })
  try {
    await events.waitUntilReady()
    const job = await queue.getJob('upload-' + video.id)
    if (!job) throw new Error('Missing transcription job')
    const result = await job.waitUntilFinished(events, 30_000)
    deepStrictEqual(result, { success: true, data: { videoId: video.id } })
    return await VideoTranscription.query()
      .where({ videoId: video.id, isCurrent: true })
      .firstOrFail()
  } finally {
    await Promise.all([worker.close(), events.close(), queue.close()])
  }
}

// Called only inside the guarded, disposable HTTP suite in agent_video_import.spec.ts.
export function registerMediaTests(context: () => Context) {
  test('repairs 23 missing posters and 28 durations without replacing five good images or touching drafts', async ({
    assert,
  }) => {
    const { owner } = context()
    const fixture = await readFile(process.env.MEMEBANK_AGENT_VIDEO_TEST_FILE!)
    const original = await makeSource(owner, fixture)
    const key = 'thumbnails/' + randomUUID() + '.jpg'
    const jpeg = execFileSync('ffmpeg', [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=blue:s=64x64',
      '-frames:v',
      '1',
      '-c:v',
      'mjpeg',
      '-f',
      'image2pipe',
      'pipe:1',
    ])
    await videoDisk(false).put(key, jpeg)
    const rows = await Video.createMany(
      Array.from({ length: 28 }, (_, i) => ({
        userId: owner.id,
        title: 'Fictif ' + i,
        uploadDate: DateTime.now(),
        filePath: original.filePath,
        isPublished: i !== 27,
        skipAutoTranscription: false,
        thumbnailPath: i < 5 ? key : null,
        durationSeconds: i % 2 ? 0 : null,
      }))
    )
    const dry = backfill('--dry-run')
    assert.equal(dry.status, 0)
    assert.include(dry.report, {
      missingThumbnails: 23,
      missingDurations: 28,
      repairedThumbnails: 0,
    })
    await original.refresh()
    assert.isNull(original.thumbnailPath)
    assert.equal(original.durationSeconds, 0)
    const apply = backfill('--apply')
    assert.equal(apply.status, 0, JSON.stringify(apply.report))
    assert.include(apply.report, { repairedThumbnails: 23, repairedDurations: 28 })
    assert.include(backfill('--apply').report, { missingThumbnails: 0, missingDurations: 0 })
    await rows[0].refresh()
    assert.equal(rows[0].thumbnailPath, key)
    assert.isTrue(jpeg.equals(await videoDisk(false).getBytes(key)))
    await rows[27].refresh()
    assert.isNull(rows[27].thumbnailPath)
    await original.refresh()
    assert.equal(original.durationSeconds, 4)
    assert.isTrue(fixture.equals(await videoDisk(false).getBytes(original.filePath)))
    const session = context().session()
    await session.login(owner.email)
    const result = await session.request('/api/v1/search?videoIds=' + original.id)
    const { data } = (await result.json()) as { data: object[] }
    assert.include(data[0], {
      durationSeconds: 4,
      thumbnailPath: '/api/v1/videos/' + original.id + '/thumbnail',
    })
    const gallery = await session.request('/gallery', { inertia: true })
    const { props } = (await gallery.json()) as {
      props: { videos: { data: { id: string; durationSeconds: number; thumbnailPath: string }[] } }
    }
    const card = props.videos.data.find((v) => rows.slice(5, 27).some((row) => row.id === v.id))!
    assert.equal(card.durationSeconds, 4)
    assert.equal(card.thumbnailPath, '/api/v1/videos/' + card.id + '/thumbnail')
  }).timeout(120_000)

  test('reports failed objects and resumes by ID, including private media by explicit request', async ({
    assert,
  }) => {
    const { owner } = context()
    const path = 'videos/' + randomUUID() + '.mp4'
    const video = await Video.create({
      userId: owner.id,
      title: 'Reprise',
      filePath: path,
      uploadDate: DateTime.now(),
      isPublished: false,
      skipAutoTranscription: true,
      thumbnailPath: 'thumbnails/missing.jpg',
    })
    assert.equal(backfill(video.id).status, 1)
    const failed = backfill(video.id, '--apply', '--include-private')
    assert.equal(failed.status, 1)
    assert.deepEqual(failed.report.failed, [video.id])
    await videoDisk(true).put(path, await readFile(process.env.MEMEBANK_AGENT_VIDEO_TEST_FILE!))
    const result = backfill(video.id, '--apply', '--include-private')
    assert.equal(result.status, 0, JSON.stringify(result.report))
    assert.include(result.report, { repairedDurations: 1, repairedThumbnails: 1 })
    await video.refresh()
    assert.isFalse(video.isPublished)
    assert.isTrue(await videoDisk(true).exists(video.thumbnailPath!))
    assert.lengthOf(await VideoTranscription.query().where('video_id', video.id), 0)
  }).timeout(60_000)

  test('isolates private remix words, media and corrections and removes them on deletion', async ({
    assert,
  }) => {
    const { owner, otherMember, session, runMediaJob } = context()
    const source = await makeSource(
      owner,
      await readFile(process.env.MEMEBANK_AGENT_VIDEO_TEST_FILE!)
    )
    const original = await VideoTranscription.create({
      videoId: source.id,
      revisionNumber: 1,
      isCurrent: true,
      status: TranscriptionStatus.AUTO_GENERATED,
      transcriptionText: 'Ananas. Mangue.',
      language: 'fr',
      generatedAt: DateTime.now(),
      segmentsJson: JSON.stringify([
        { start: 0.6, end: 1.2, text: 'Ananas.' },
        { start: 2, end: 3, text: 'Mangue.' },
      ]),
    })
    const clip = await createClip(source, otherMember, 400, 1800)
    const [transcript, media] = await Promise.all([indexClip(clip), runMediaJob(clip.id)])
    assert.equal(transcript.transcriptionText, 'Ananas.')
    assert.deepEqual(transcript.segments, [{ start: 0.2, end: 0.8, text: 'Ananas.' }])
    assert.equal(media.remixedFromVideoId, source.id)
    await clip.refresh()
    assert.isFalse(clip.isPublished)
    assert.isTrue(!!media.thumbnailPath)
    const author = session()
    const outsider = session()
    await Promise.all([author.login(otherMember.email), outsider.login(owner.email)])
    const path = '/api/v1/videos/' + clip.id
    for (const suffix of ['/transcription', '/transcription/history', '/thumbnail', '/media']) {
      const denied = await outsider.request(path + suffix)
      const allowed = await author.request(path + suffix)
      assert.equal(denied.status, 404)
      assert.equal(allowed.status, 200)
      await allowed.body?.cancel()
    }
    const catalog = await User.catalogTokens.create(otherMember, ['video:read'])
    const token = catalog.value!.release()
    const search = async (term: string) => {
      const result = await fetch(
        'http://127.0.0.1:46388/api/v1/search?includeOwnImports=1&videoIds=' +
          clip.id +
          '&q=' +
          term,
        {
          headers: { authorization: 'Bearer ' + token },
        }
      )
      assert.equal(result.status, 200)
      return ((await result.json()) as { data: unknown[] }).data
    }
    assert.lengthOf(await search('Ananas'), 0)
    const ownSearch = await author.request(
      '/api/v1/search?mode=mine&videoIds=' + clip.id + '&q=Ananas'
    )
    const result = (await ownSearch.json()) as { data: { id: string; match: object }[] }
    assert.equal(result.data[0].id, clip.id)
    assert.deepEqual(result.data[0].match, { text: 'Ananas.', startMs: 200 })
    const child = await createClip(clip, otherMember, 100, 1100)
    const childTranscript = await indexClip(child)
    assert.equal(child.remixedFromVideoId, clip.id)
    assert.deepEqual(childTranscript.segments, [{ start: 0.1, end: 0.7, text: 'Ananas.' }])
    const form = new FormData()
    form.set('text', 'Goyave.')
    const denied = await outsider.request(path + '/transcription/correct', { upload: form })
    const allowed = await author.request(path + '/transcription/correct', { upload: form })
    assert.equal(denied.status, 404)
    assert.equal(allowed.status, 302)
    const queue = new Queue('transcription', { connection })
    try {
      const job = new Job(queue, 'transcription', { videoId: clip.id, filePath: clip.filePath })
      const retry = await processTranscriptionJob(job)
      assert.isTrue(retry.data.skipped)
      await processThumbnailJob(job)
      await clip.refresh()
      assert.equal(clip.thumbnailPath, media.thumbnailPath)
      assert.isFalse(clip.isPublished)
      const rows = await VideoTranscription.query().where('video_id', clip.id)
      assert.lengthOf(rows, 2)
      assert.equal(rows.find((t) => t.isCurrent)?.transcriptionText, 'Goyave.')
      await original.refresh()
      assert.equal(original.transcriptionText, 'Ananas. Mangue.')
      await childTranscript.refresh()
      assert.equal(childTranscript.transcriptionText, 'Ananas.')
      const published = await author.request('/videos/' + clip.id + '/publish', { post: true })
      assert.equal(published.status, 302)
      assert.lengthOf(await search('Goyave'), 1)
      assert.lengthOf(await search('Mangue'), 0)
      assert.lengthOf(await search('Ananas'), 0)
      await clip.delete()
      assert.lengthOf(await search('Goyave'), 0)
      const deleted = await processTranscriptionJob(job)
      const poster = await processThumbnailJob(job)
      assert.isTrue(deleted.data.skipped)
      assert.isTrue(poster.data.skipped)
      assert.lengthOf(await VideoTranscription.query().where('video_id', clip.id), 0)
    } finally {
      await queue.close()
    }
  }).timeout(60_000)

  test('keeps untimed corrections only when a crop preserves the entire audio', async ({
    assert,
  }) => {
    const { owner, otherMember } = context()
    const source = await makeSource(
      owner,
      await readFile(process.env.MEMEBANK_AGENT_VIDEO_TEST_FILE!)
    )
    await source.merge({ durationSeconds: 4 }).save()
    const correction = await VideoTranscription.create({
      videoId: source.id,
      revisionNumber: 1,
      isCurrent: true,
      status: TranscriptionStatus.COMMUNITY_CORRECTED,
      transcriptionText: 'Zòt ka tonbé love.',
      language: 'fr',
      generatedAt: DateTime.now(),
    })
    const crop: Crop = {
      format: '9:16',
      sourceWidth: 90,
      sourceHeight: 160,
      x: 9,
      y: 16,
      width: 72,
      height: 128,
    }
    const full = await createClip(source, otherMember, 0, 4000, crop)
    const transcript = await indexClip(full)
    assert.equal(transcript.transcriptionText, correction.transcriptionText)
    assert.equal(transcript.language, correction.language)
    assert.isNull(transcript.segments)
    assert.isFalse(full.isPublished)

    // Both clips would be displayed as 4 s. An unavailable local provider
    // must not cause the shorter clip to inherit its parent's entire text.
    const shorter = await createClip(source, otherMember, 0, 3999, crop)
    const queue = new Queue('transcription', { connection })
    const provider = aiConfig.provider
    try {
      aiConfig.provider = 'ollama'
      const job = new Job(queue, 'transcription', {
        videoId: shorter.id,
        filePath: shorter.filePath,
      })
      await assert.rejects(() => processTranscriptionJob(job), 'Video transcription failed')
      const failed = await VideoTranscription.query()
        .where({ videoId: shorter.id, isCurrent: true })
        .firstOrFail()
      assert.equal(failed.transcriptionText, '')
      assert.equal(failed.status, TranscriptionStatus.FAILED)
      await queue.remove('upload-' + shorter.id)
    } finally {
      aiConfig.provider = provider
      await queue.close()
    }
  }).timeout(60_000)

  test('keeps the poster through a provider failure and accepts only one concurrent retry', async ({
    assert,
  }) => {
    const { owner, otherMember, runMediaJob } = context()
    const source = await makeSource(
      owner,
      await readFile(process.env.MEMEBANK_AGENT_VIDEO_TEST_FILE!)
    )
    const clip = await createClip(source, otherMember, 0, 1500)
    const queue = new Queue('transcription', { connection })
    const job = new Job(queue, 'transcription', { videoId: clip.id, filePath: clip.filePath })
    const provider = aiConfig.provider
    try {
      aiConfig.provider = 'ollama'
      await assert.rejects(() => processTranscriptionJob(job), 'Video transcription failed')
      const failed = await VideoTranscription.query()
        .where({ videoId: clip.id, isCurrent: true })
        .firstOrFail()
      assert.equal(failed.status, TranscriptionStatus.FAILED)
      assert.equal(failed.transcriptionText, '')
      const media = await runMediaJob(clip.id)
      assert.isTrue(!!media.thumbnailPath)
      await VideoTranscription.create({
        videoId: source.id,
        revisionNumber: 1,
        status: TranscriptionStatus.AUTO_GENERATED,
        transcriptionText: 'Mangue.',
        language: 'fr',
        isCurrent: true,
        generatedAt: DateTime.now(),
        segmentsJson: JSON.stringify([{ start: 0.1, end: 1.1, text: 'Mangue.' }]),
      })
      const results = await Promise.all([
        processTranscriptionJob(job),
        processTranscriptionJob(job),
      ])
      assert.lengthOf(
        results.filter((result) => result.data.skipped),
        1
      )
      const rows = await VideoTranscription.query().where('video_id', clip.id)
      assert.lengthOf(rows, 2)
      assert.equal(rows.find((t) => t.isCurrent)?.transcriptionText, 'Mangue.')
      await clip.refresh()
      assert.isFalse(clip.isPublished)
      assert.equal(clip.thumbnailPath, media.thumbnailPath)
    } finally {
      aiConfig.provider = provider
      await queue.close()
    }
  }).timeout(30_000)

  test('uses the last chosen frame, preserves it on replay and keeps a silent clip editable', async ({
    assert,
  }) => {
    const { owner, otherMember, runMediaJob, session } = context()
    // Model the editor's optional column in the isolated schema until that migration lands.
    const schema = db.connection().schema
    if (!(await schema.hasColumn('video_remixes', 'cover_ms')))
      await schema.alterTable('video_remixes', (table) => table.integer('cover_ms').nullable())
    const file = join(dirname(process.env.MEMEBANK_AGENT_VIDEO_TEST_FILE!), 'silent.mp4')
    execFileSync('ffmpeg', [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      "color=red:s=160x90:r=25:d=3,drawbox=color=blue:t=fill:enable='gte(t,2.4)'",
      file,
    ])
    const source = await makeSource(owner, await readFile(file))
    const clip = await createClip(source, otherMember, 500, 2500)
    await db.from('video_remixes').where('video_id', clip.id).update({ cover_ms: 2499 })
    const media = await runMediaJob(clip.id)
    const jpeg = await videoDisk(true).getBytes(media.thumbnailPath!)
    const rgb = execFileSync(
      'ffmpeg',
      [
        '-loglevel',
        'error',
        '-i',
        'pipe:0',
        '-vf',
        'scale=1:1',
        '-pix_fmt',
        'rgb24',
        '-f',
        'rawvideo',
        'pipe:1',
      ],
      { input: jpeg }
    )
    assert.isAbove(rgb[2], 200)
    const queue = new Queue('video-processing', { connection })
    try {
      await processThumbnailJob(
        new Job(queue, 'video-processing', {
          videoId: clip.id,
          filePath: clip.filePath,
          regenerate: true,
          deleteOld: true,
        })
      )
      await clip.refresh()
      assert.equal(clip.thumbnailPath, media.thumbnailPath)
      assert.deepEqual(await videoDisk(true).getBytes(media.thumbnailPath!), jpeg)
    } finally {
      await queue.close()
    }
    const transcript = await indexClip(clip)
    assert.equal(transcript.transcriptionText, '')
    assert.equal(transcript.status, TranscriptionStatus.AUTO_GENERATED)
    const author = session()
    await author.login(otherMember.email)
    const form = new FormData()
    form.set('text', 'Correction manuelle.')
    const correction = await author.request(
      '/api/v1/videos/' + clip.id + '/transcription/correct',
      { upload: form }
    )
    assert.equal(correction.status, 302)
    await transcript.refresh()
    assert.isFalse(transcript.isCurrent)
    await clip.refresh()
    assert.isFalse(clip.isPublished)
  }).timeout(30_000)

  test('publishes and finds web speech in SQL with or without embedding jobs', async ({
    assert,
  }) => {
    const { owner, session } = context()
    const web = session()
    await web.login(owner.email)
    const fixture = Uint8Array.from(await readFile(process.env.MEMEBANK_AGENT_VIDEO_TEST_FILE!))
    const text = 'Des pommes rouges.'
    const provider = getAIServiceFactory().getTranscriptionService()
    provider.healthCheck = async () => ({ healthy: true })
    provider.transcribe = async () => ({ text, language: 'fr' })
    const original = env.get('EMBEDDINGS_ENABLED')
    const embeddings = new Queue('embedding', { connection })
    try {
      for (const enabled of [false, true]) {
        env.set('EMBEDDINGS_ENABLED', String(enabled))
        const title = 'Recette ' + randomUUID()
        const form = new FormData()
        form.set('video', new Blob([fixture], { type: 'video/mp4' }), 'fixture.mp4')
        form.set('title', title)
        const uploaded = await web.request('/videos/upload', { upload: form })
        assert.equal(uploaded.headers.get('location'), '/gallery')
        const video = await Video.findByOrFail('title', title)
        const transcript = await indexClip(video)
        assert.equal(transcript.transcriptionText, text)
        await video.refresh()
        assert.isTrue(video.isPublished)
        const search = await web.request('/api/v1/search?q=pommes&videoIds=' + video.id)
        const { data } = (await search.json()) as { data: { id: string }[] }
        assert.lengthOf(data, 1)
        assert.equal(data[0].id, video.id)
        const job = await embeddings.getJob('embedding-' + video.id)
        if (!enabled) {
          assert.isUndefined(job)
          continue
        }
        if (!job) throw new Error('Missing embedding job')
        assert.deepEqual(job.data, { videoId: video.id, transcription: text })

        // Simulate a worker restart with the flag off while the job is still pending.
        env.set('EMBEDDINGS_ENABLED', 'false')
        const events = new QueueEvents('embedding', { connection })
        const worker = new Worker('embedding', processEmbeddingJob, { connection })
        try {
          await events.waitUntilReady()
          const result = await job.waitUntilFinished(events, 5000)
          assert.deepEqual(result, { success: true, data: { skipped: true } })
          const completed = await embeddings.getJob('embedding-' + video.id)
          assert.equal(completed?.attemptsMade, 1)
        } finally {
          await Promise.all([worker.close(), events.close()])
        }
      }
    } finally {
      resetAIServiceFactory()
      env.set('EMBEDDINGS_ENABLED', original)
      if (original === undefined) delete process.env.EMBEDDINGS_ENABLED
      await embeddings.close()
    }
  }).timeout(30_000)

  if (process.env.MEMEBANK_SPEECH_FILE) {
    test('transcribes the actual rendered speech locally when the source has no timecodes', async ({
      assert,
    }) => {
      const { owner, otherMember } = context()
      const file = join(dirname(process.env.MEMEBANK_AGENT_VIDEO_TEST_FILE!), 'speech.mp4')
      execFileSync('ffmpeg', [
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=red:s=160x90:d=7',
        '-i',
        process.env.MEMEBANK_SPEECH_FILE!,
        '-c:a',
        'aac',
        file,
      ])
      const source = await makeSource(owner, await readFile(file))
      await VideoTranscription.create({
        videoId: source.id,
        revisionNumber: 1,
        status: TranscriptionStatus.IMPORTED,
        isCurrent: true,
        transcriptionText: 'Autre phrase, absente du clip.',
        generatedAt: DateTime.now(),
        language: 'fr',
      })
      const clip = await createClip(source, otherMember, 0, 5500)
      const transcript = await indexClip(clip)
      assert.match(transcript.transcriptionText, /pommes/i)
      assert.notInclude(transcript.transcriptionText, 'absente')
      assert.isAtLeast(transcript.segments!.length, 1)
      await clip.refresh()
      assert.isFalse(clip.isPublished)
    }).timeout(60_000)
  }
}
