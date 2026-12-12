import { test } from '@japa/runner'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { excerptTranscript } from '#services/remix_transcription'
import { coverPosition } from '#services/video_metadata'
import {
  coversTimeline,
  extractSpeechAudio,
  extractThumbnail,
  thumbnailReadable,
  videoDuration,
} from '#services/video_media'
import { readWhisperResult } from '#services/ai/providers/whisper_cpp_transcription'
import VideoTranscription from '#models/video_transcription'

const source = {
  transcriptionText: 'Un matin. À midi. Le soir.',
  language: 'fr',
  segments: [
    { start: 0.1, end: 0.9, text: 'Un matin.' },
    { start: 1.25, end: 1.75, text: 'À midi.' },
    { start: 2, end: 2.7, text: 'Le soir.' },
  ],
}

test.group('Remix transcript isolation', () => {
  test('distinguishes container padding from a real one-millisecond cut', ({ assert }) => {
    const video = { codec_type: 'video', start_time: '0', duration: '3.851000' }
    const audio = { codec_type: 'audio', start_time: '0', duration: '3.924172' }
    assert.isTrue(coversTimeline(3924, 3.925, [video, audio]))
    assert.isTrue(coversTimeline(3925, 3.925, [video, audio]))
    assert.isFalse(coversTimeline(3923, 3.925, [video, audio]))
    assert.isFalse(coversTimeline(3924, 3.925, [video, { ...audio, duration: '3.925' }]))
    assert.isFalse(coversTimeline(3924, 3.925, [video, { ...audio, duration: '3.924' }]))
    assert.isFalse(coversTimeline(3924, 3.925, [video, { ...audio, duration: undefined }]))
    assert.isFalse(coversTimeline(3924, 3.925, [video, { ...audio, start_time: '0.2' }]))
  })

  test('keeps only fully selected segments and rebases twice', ({ assert }) => {
    const clip = excerptTranscript(source, 900, 2000)
    assert.deepEqual(clip, {
      text: 'À midi.',
      language: 'fr',
      segments: [{ start: 0.35, end: 0.85, text: 'À midi.' }],
    })
    const child = excerptTranscript(
      {
        transcriptionText: clip!.text,
        language: 'fr',
        segments: clip!.segments!,
      },
      350,
      850
    )
    assert.deepEqual(child?.segments, [{ start: 0, end: 0.5, text: 'À midi.' }])
    assert.equal(source.segments[1].start, 1.25)
  })

  test('falls back to the rendered audio when alignment is missing, partial or unreliable', ({
    assert,
  }) => {
    for (const [from, to] of [
      [1000, 1300],
      [300, 1800],
      [900, 1100],
    ]) {
      assert.isNull(excerptTranscript(source, from, to))
    }
    for (const invalid of [
      { segments: null },
      { segments: [] },
      { transcriptionText: 'Version corrigée.' },
      { confidence: 0.1 },
      { segments: [{ start: 1, end: 2, text: source.transcriptionText, confidence: 0.1 }] },
      { segments: [{ start: Number.NaN, end: 2, text: source.transcriptionText }] },
      { segments: [source.segments[1], source.segments[0], source.segments[2]] },
    ])
      assert.isNull(excerptTranscript({ ...source, ...invalid }, 0, 3000))
  })

  test('reads both PostgreSQL JSONB and legacy JSON and converts Whisper milliseconds to seconds', ({
    assert,
  }) => {
    const revision = new VideoTranscription()
    revision.segmentsJson = source.segments
    assert.deepEqual(revision.segments, source.segments)
    revision.segmentsJson = JSON.stringify(source.segments)
    assert.deepEqual(revision.segments, source.segments)
    revision.segmentsJson = '{}'
    assert.isNull(revision.segments)
    revision.segmentsJson = '{'
    assert.isNull(revision.segments)
    const result = readWhisperResult(
      JSON.stringify({
        transcription: [{ offsets: { from: 340, to: 750 }, text: '  Réplique A.  ' }],
      }),
      'fr'
    )
    assert.deepEqual(result.segments, [{ start: 0.34, end: 0.75, text: 'Réplique A.' }])
    assert.equal(result.text, 'Réplique A.')
  })
})

function render(path: string, args: string[]) {
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', ...args, path], { timeout: 10_000 })
}

function pixel(jpeg: Buffer) {
  return execFileSync(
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
}

test.group('Media probes on synthetic files', (group) => {
  let directory: string
  group.setup(async () => {
    directory = await mkdtemp(join(tmpdir(), 'media-fixture-'))
  })
  group.teardown(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  test('respects rotation and a single-frame clip without audio', async ({ assert }) => {
    const path = join(directory, 'short.mp4')
    const rotated = join(directory, 'portrait.mp4')
    render(path, ['-f', 'lavfi', '-i', 'color=blue:s=160x90:r=25:d=0.04', '-c:v', 'libx264'])
    const rotation = execFileSync('ffmpeg', ['-hide_banner', '-h', 'full'], {
      maxBuffer: 8 * 1024 * 1024,
    }).includes('-display_rotation')
    render(
      rotated,
      rotation
        ? ['-display_rotation', '90', '-i', path, '-c', 'copy']
        : ['-i', path, '-c', 'copy', '-metadata:s:v:0', 'rotate=90']
    )
    const duration = await videoDuration(rotated)
    assert.closeTo(duration, 0.04, 0.001)
    assert.isNull(await extractSpeechAudio(rotated))
    const jpeg = await extractThumbnail(rotated, duration)
    assert.isTrue(await thumbnailReadable(jpeg))
    assert.isFalse(await thumbnailReadable(Buffer.from('Not an image')))
    const dimensions = execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', 'pipe:0'],
      { input: jpeg, encoding: 'utf8' }
    ).trim()
    assert.equal(dimensions, '360,640')
  }).timeout(15_000)

  test('skips automatic black frames, respects a chosen black frame and finds the last frame', async ({
    assert,
  }) => {
    const path = join(directory, 'landscape.mp4')
    render(path, [
      '-f',
      'lavfi',
      '-i',
      'color=red:s=160x90:d=1:r=25',
      '-f',
      'lavfi',
      '-i',
      'color=black:s=160x90:d=2:r=25',
      '-f',
      'lavfi',
      '-i',
      'color=blue:s=160x90:d=1:r=25',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=16000:cl=mono:d=4',
      '-filter_complex',
      '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]',
      '-map',
      '[v]',
      '-map',
      '3:a',
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
    ])
    const duration = await videoDuration(path)
    assert.equal(duration, 4)
    assert.isNull(await extractSpeechAudio(path))
    assert.isAbove(pixel(await extractThumbnail(path, duration))[0], 200)
    const cover = coverPosition({ start_ms: 500, end_ms: 4500, cover_ms: 2500 })
    assert.equal(cover, 2)
    assert.isBelow(Math.max(...pixel(await extractThumbnail(path, duration, cover))), 15)
    assert.isAbove(pixel(await extractThumbnail(path, duration, duration))[2], 200)
  }).timeout(15_000)
})
