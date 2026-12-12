import { execFile } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import limits from 'memebank-upload/upload-limits.json' with { type: 'json' }
import type Video from '#models/video'
import type VideoRemix from '#models/video_remix'
import { videoAssetStream, videoDisk } from '#services/video_storage'
import { reachesSourceEnd } from '#services/video_media'
import { MAX_DIMENSION, validCrop } from '../../shared/remix_crop.js'
import { clipError, MAX_REMIX_DURATION_MS } from '../../shared/remix_timeline.js'

const execute = promisify(execFile)
const MAX_BYTES = limits.videoMiB * 1024 * 1024
const TRANSFER_TIMEOUT_MS = 60_000
const FORMAT_INPUT_ARGS = [
  '-protocol_whitelist',
  'file',
  '-format_whitelist',
  'mov,matroska,ogg,avi',
]

export class InvalidRemix extends Error {}

function runTool(tool: 'ffmpeg' | 'ffprobe', args: string[], timeout: number) {
  return execute(tool, args, {
    timeout,
    killSignal: 'SIGKILL',
    maxBuffer: 512 * 1024,
    env: { PATH: process.env.PATH, LANG: 'C' },
  })
}

export async function downloadSource(video: Video, destination: string) {
  let inputBytes = 0
  const cap = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      inputBytes += chunk.length
      if (inputBytes > MAX_BYTES) {
        callback(new InvalidRemix(`La vidéo d’origine dépasse ${limits.videoMiB} Mio.`))
        return
      }
      callback(null, chunk)
    },
  })
  const source = await videoAssetStream(video.filePath, video.skipAutoTranscription)
  await pipeline(source, cap, createWriteStream(destination, { flags: 'wx' }), {
    signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
  })
}

async function probe(path: string) {
  try {
    const { stdout } = await runTool(
      'ffprobe',
      [
        '-v',
        'error',
        ...FORMAT_INPUT_ARGS,
        '-select_streams',
        'V:0',
        '-show_entries',
        'format=duration:stream=width,height,sample_aspect_ratio:stream_side_data=rotation:stream_tags=rotate',
        '-of',
        'json',
        path,
      ],
      15_000
    )
    const result = JSON.parse(stdout) as {
      format?: { duration?: string }
      streams?: Array<{
        width?: number
        height?: number
        sample_aspect_ratio?: string
        side_data_list?: { rotation?: number }[]
        tags?: { rotate?: string }
      }>
    }
    const duration = Number(result.format?.duration)
    const stream = result.streams?.[0]
    if (!Number.isFinite(duration) || duration <= 0 || !stream?.width || !stream.height) return null
    const rotation = Number(
      stream.side_data_list?.find((item) => item.rotation !== undefined)?.rotation ??
        stream.tags?.rotate ??
        0
    )
    const [num, den] = (stream.sample_aspect_ratio || '').split(':').map(Number)
    const sar = num > 0 && den > 0 ? num / den : 1
    return { duration, width: stream.width, height: stream.height, rotation, sar }
  } catch {
    return null
  }
}

function renderFilters(
  crop: VideoRemix['crop'],
  input: NonNullable<Awaited<ReturnType<typeof probe>>>,
  editing: boolean
) {
  const filters: string[] = []
  if (crop) {
    // FFmpeg autorotates before -vf. Match the browser's oriented, square-pixel grid
    // to the actual stream, never trust the dimensions posted by the client alone.
    const { width, height, rotation, sar } = input
    const swapped = Math.abs(rotation % 180) === 90
    const w = swapped ? crop.sourceHeight : crop.sourceWidth
    const h = swapped ? crop.sourceWidth : crop.sourceHeight
    const displayMatches =
      (h === height && Math.abs(w - width * sar) < 1) ||
      (w === width && Math.abs(h - height / sar) < 1)
    if (!validCrop(crop) || rotation % 90 !== 0 || !displayMatches) {
      throw new InvalidRemix('Le cadre ne correspond pas à la vidéo d’origine.')
    }
    if (sar !== 1) {
      filters.push(`scale=${crop.sourceWidth}:${crop.sourceHeight}`, 'setsar=1')
    }
    filters.push(`crop=w=${crop.width}:h=${crop.height}:x=${crop.x}:y=${crop.y}:exact=1`)
  }
  // Keep the chosen pixel dimensions when replacing the original.
  filters.push(
    editing
      ? 'scale=trunc(iw/2)*2:trunc(ih/2)*2'
      : 'scale=w=min(1080\\,iw):h=min(1080\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2'
  )
  return filters.join(',')
}

export async function extract(
  remix: Pick<VideoRemix, 'startMs' | 'endMs' | 'crop' | 'coverMs'>,
  inputPath: string,
  outputPath: string,
  editing = false
) {
  const input = await probe(inputPath)
  if (!input)
    throw new InvalidRemix('La vidéo d’origine est illisible ou son format est incompatible.')
  if (input.width > MAX_DIMENSION || input.height > MAX_DIMENSION) {
    throw new InvalidRemix('La définition de la vidéo d’origine dépasse 4096 pixels.')
  }
  if (remix.endMs > Math.round(input.duration * 1000)) {
    throw new InvalidRemix('La fin de l’extrait dépasse la durée de la vidéo d’origine.')
  }

  const invalid = clipError(remix, Math.round(input.duration * 1000))
  if (
    invalid &&
    !(
      editing &&
      remix.startMs === 0 &&
      (await reachesSourceEnd(inputPath, remix.endMs)) &&
      remix.endMs > MAX_REMIX_DURATION_MS
    )
  )
    throw new InvalidRemix(invalid)
  if (
    remix.coverMs !== null &&
    (!Number.isInteger(remix.coverMs) ||
      remix.coverMs < remix.startMs ||
      remix.coverMs >= remix.endMs)
  ) {
    throw new InvalidRemix('L’image de couverture doit appartenir au passage.')
  }

  const duration = (remix.endMs - remix.startMs) / 1000
  await runTool(
    'ffmpeg',
    [
      '-v',
      'error',
      '-nostdin',
      ...FORMAT_INPUT_ARGS,
      '-threads',
      '2',
      '-ss',
      (remix.startMs / 1000).toFixed(3),
      '-i',
      inputPath,
      '-t',
      duration.toFixed(3),
      '-map',
      '0:V:0',
      '-map',
      '0:a:0?',
      '-map_metadata',
      '-1',
      '-map_chapters',
      '-1',
      '-vf',
      renderFilters(remix.crop, input, editing),
      '-fpsmax',
      '30',
      '-c:v',
      'libx264',
      '-threads:v',
      '2',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      '-fs',
      String(MAX_BYTES + 1),
      outputPath,
    ],
    120_000
  )
  const { size } = await stat(outputPath)
  if (size > MAX_BYTES) throw new InvalidRemix(`L’extrait dépasse ${limits.videoMiB} Mio.`)
  const output = await probe(outputPath)
  if (!output || Math.abs(output.duration - duration) > Math.min(0.15, duration / 2)) {
    throw new InvalidRemix('Le montage n’a pas produit un extrait complet.')
  }
  return {
    size,
    duration: output.duration,
    durationSeconds: Math.max(1, Math.round(output.duration)),
  }
}

export async function uploadOutput(key: string, path: string, size: number, privateDisk = true) {
  const input = createReadStream(path)
  const timer = setTimeout(
    () => input.destroy(new Error('Remix storage timed out')),
    TRANSFER_TIMEOUT_MS
  )
  try {
    await videoDisk(privateDisk).putStream(key, input, {
      contentLength: size,
      contentType: 'video/mp4',
    })
  } finally {
    clearTimeout(timer)
    input.destroy()
  }
}
