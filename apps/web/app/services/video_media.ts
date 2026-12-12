import { execFile } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import limits from 'memebank-upload/upload-limits.json' with { type: 'json' }
import type Video from '#models/video'
import { videoAssetStream } from '#services/video_storage'

const run = promisify(execFile)
const inputOptions = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,ogg,avi']
const toolOptions = {
  killSignal: 'SIGKILL',
  maxBuffer: 2 * 1024 * 1024,
  env: { PATH: process.env.PATH, LANG: 'C' },
} as const

// Always resolve the key and private disk from the persisted video, never a queue payload.
export async function withLocalVideo<T>(video: Video, use: (path: string) => Promise<T>) {
  const directory = await mkdtemp(join(tmpdir(), 'memebank-media-'))
  const path = join(directory, 'input')
  try {
    let size = 0
    const cap = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length
        if (size > limits.videoMiB * 1024 * 1024) return done(new Error('Video too large'))
        done(null, chunk)
      },
    })
    const stream = await videoAssetStream(video.filePath, video.skipAutoTranscription)
    await pipeline(stream, cap, createWriteStream(path, { flags: 'wx' }), {
      signal: AbortSignal.timeout(60_000),
    })
    return await use(path)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function probe(path: string, args: string[]) {
  const { stdout } = await run('ffprobe', ['-v', 'error', ...inputOptions, ...args, path], {
    ...toolOptions,
    timeout: 15_000,
  })
  return stdout
}

export async function videoDuration(path: string) {
  const output = await probe(path, [
    '-select_streams',
    'V:0',
    '-show_entries',
    'format=duration:stream=width,height,duration',
    '-of',
    'json',
  ])
  const { format, streams } = JSON.parse(output)
  const video = streams?.[0]
  const duration = Number(format?.duration ?? video?.duration)
  if (!video?.width || !video?.height || !(duration > 0) || !Number.isFinite(duration))
    throw new Error('Unreadable video or unknown duration')
  return duration
}

type Track = { codec_type: string; start_time?: string; duration?: string }

// Some MP4 containers round their duration up to a whole millisecond. Accept a
// shorter browser time only when all playable tracks prove the gap is padding.
export function coversTimeline(endMs: number, container: number, streams: Track[]) {
  if (!Number.isFinite(container) || container <= 0) return false
  if (endMs === Math.round(container * 1000)) return true
  const tracks = streams.filter((s) => s.codec_type === 'video' || s.codec_type === 'audio')
  if (
    !tracks.length ||
    tracks.some((track) => Number(track.start_time) !== 0 || !(Number(track.duration) > 0))
  )
    return false
  const last = Math.max(...tracks.map((track) => Number(track.duration)))
  const paddingUs = Math.round((container - last) * 1_000_000)
  return paddingUs >= 0 && paddingUs < 1000 && endMs === Math.round(last * 1000)
}

export async function reachesSourceEnd(path: string, endMs: number) {
  const output = await probe(path, [
    '-show_entries',
    'format=duration:stream=codec_type,start_time,duration',
    '-of',
    'json',
  ])
  const { format, streams } = JSON.parse(output)
  return coversTimeline(endMs, Number(format?.duration), streams ?? [])
}

// A chosen cover is a position on the rendered clip. Seek to the frame actually
// displayed there, including the last frame when the end falls between frames.
async function coverFrame(path: string, seconds: number) {
  const output = await probe(path, [
    '-select_streams',
    'V:0',
    '-show_entries',
    'frame=best_effort_timestamp_time',
    '-of',
    'csv=p=0',
  ])
  const times = output
    .split('\n')
    .map((line) => Number.parseFloat(line))
    .filter(Number.isFinite)
  if (!times.length) throw new Error('No video frames')
  const first = times[0]
  const time = times.filter((value) => value - first <= seconds + 0.000001).at(-1) ?? first
  return Math.max(0, time - first - 0.000001)
}

export async function extractThumbnail(path: string, duration: number, coverSeconds?: number) {
  const positions =
    coverSeconds === undefined
      ? [duration * 0.5, duration * 0.2, duration * 0.8, 0, duration * 0.95]
      : [await coverFrame(path, coverSeconds)]
  let fallback: Buffer | undefined
  for (const seconds of positions) {
    const { stdout, stderr } = await run(
      'ffmpeg',
      [
        '-nostdin',
        '-hide_banner',
        '-nostats',
        ...inputOptions,
        '-threads',
        '2',
        '-ss',
        seconds.toFixed(6),
        '-i',
        path,
        '-map',
        '0:V:0',
        '-frames:v',
        '1',
        '-vf',
        'scale=640:640:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,blackframe=amount=95:threshold=32',
        '-pix_fmt',
        'yuvj420p',
        '-q:v',
        '2',
        '-c:v',
        'mjpeg',
        '-f',
        'image2pipe',
        'pipe:1',
      ],
      { ...toolOptions, timeout: 30_000, encoding: 'buffer' }
    )
    if (!stdout.length) continue
    if (coverSeconds !== undefined || !stderr.includes('pblack:')) return stdout
    fallback ??= stdout
  }
  if (!fallback) throw new Error('Could not decode a video frame')
  return fallback
}

// Decode one pixel instead of treating a nonempty error page as a valid poster.
// A tool failure or timeout must never authorize replacing an existing image.
export async function thumbnailReadable(bytes: Uint8Array) {
  if (!bytes.length) return false
  const decode = run(
    'ffmpeg',
    [
      '-v',
      'error',
      '-nostdin',
      '-protocol_whitelist',
      'pipe',
      '-f',
      'image2pipe',
      '-i',
      'pipe:0',
      '-vf',
      'scale=1:1',
      '-pix_fmt',
      'rgb24',
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { ...toolOptions, timeout: 10_000, encoding: 'buffer' }
  )
  decode.child.stdin?.on('error', () => {}).end(bytes)
  try {
    const { stdout } = await decode
    return stdout.length === 3
  } catch (error) {
    const failure = error as { stderr?: Buffer; killed?: boolean }
    if (
      !failure.killed &&
      (failure.stderr?.includes('Invalid data found when processing input') ||
        failure.stderr?.includes('Output file does not contain any stream'))
    )
      return false
    throw error
  }
}

// An absent stream or digital silence should yield an editable empty revision.
// Transcribing pure silence with Whisper can otherwise produce invented words.
export async function extractSpeechAudio(path: string) {
  const audio = await probe(path, [
    '-select_streams',
    'a:0',
    '-show_entries',
    'stream=index',
    '-of',
    'csv=p=0',
  ])
  if (!audio.trim()) return null
  const wav = path + '.wav'
  const maxBytes = 128 * 1024 * 1024
  const { stderr } = await run(
    'ffmpeg',
    [
      '-nostdin',
      '-hide_banner',
      '-nostats',
      ...inputOptions,
      '-threads',
      '2',
      '-i',
      path,
      '-map',
      '0:a:0',
      '-af',
      'aresample=async=1:first_pts=0,volumedetect',
      '-ar',
      '16000',
      '-ac',
      '1',
      '-c:a',
      'pcm_s16le',
      '-fs',
      String(maxBytes),
      wav,
    ],
    { ...toolOptions, timeout: 120_000 }
  )
  const { size } = await stat(wav)
  if (size >= maxBytes) throw new Error('Audio too large')
  const peak = stderr.match(/max_volume:\s*(-?[\d.]+|-inf) dB/)?.[1]
  if (peak === '-inf' || Number(peak) <= -70) return null
  if (!Number.isFinite(Number(peak))) throw new Error('Could not measure audio level')
  return wav
}
