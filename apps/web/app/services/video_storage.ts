import { Readable } from 'node:stream'
import { open, readFile } from 'node:fs/promises'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import env from '#start/env'

export function privateBucketName() {
  return env.get('R2_ENDPOINT')
    ? env.get('R2_PRIVATE_BUCKET')
    : env.get('MINIO_PRIVATE_BUCKET', 'memes-agent-private')
}

export function videoDisk(agentImport: boolean) {
  return drive.use(agentImport ? 'agentSpaces' : 'spaces')
}

export async function uploadThumbnail(path: string, jpeg: Buffer, privateDisk: boolean) {
  const disk = videoDisk(privateDisk)
  await disk.put(path, jpeg, { contentType: 'image/jpeg', visibility: 'private' })
  if (!jpeg.equals(await disk.getBytes(path))) throw new Error('Thumbnail verification failed')
}

// Earlier versions stored either object keys or the configured storage URL.
function objectKey(path: string, agentImport: boolean) {
  if (!/^https?:\/\//i.test(path)) return path.replace(/^\//, '')
  const url = new URL(path)
  const bucket = agentImport
    ? privateBucketName()
    : env.get('R2_BUCKET') || env.get('MINIO_BUCKET', 'memes')
  const endpoints = [
    env.get('R2_PUBLIC_URL'),
    ...[env.get('R2_ENDPOINT'), env.get('MINIO_ENDPOINT'), env.get('MINIO_PUBLIC_URL')]
      .filter(Boolean)
      .map((base) => base!.replace(/\/$/, '') + '/' + bucket),
  ]
  for (const endpoint of endpoints) {
    if (!endpoint) continue
    const base = new URL(endpoint.replace(/\/$/, '') + '/')
    if (base.origin === url.origin && url.pathname.startsWith(base.pathname)) {
      return decodeURIComponent(url.pathname.slice(base.pathname.length))
    }
  }
  throw new Error('Unknown video storage endpoint')
}

// The bundled fixtures have UUID filenames. Keep reads inside that directory.
function bundledPath(key: string, agentImport: boolean) {
  const bundled = key.match(
    /^(?:seed\/memes\/)?((?:videos|thumbnails)\/[a-f\d-]{36}\.(?:mp4|jpg))$/i
  )
  return !agentImport && bundled ? app.makePath('resources/seed/memes', bundled[1]) : null
}

export async function videoAssetBytes(path: string, agentImport: boolean) {
  const key = objectKey(path, agentImport)
  const bundled = bundledPath(key, agentImport)
  if (bundled) {
    try {
      return await readFile(bundled)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  return videoDisk(agentImport).getBytes(key)
}

export async function videoAssetStream(path: string, agentImport: boolean) {
  const key = objectKey(path, agentImport)
  const bundled = bundledPath(key, agentImport)
  if (bundled) {
    try {
      const file = await open(bundled, 'r')
      return file.createReadStream()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  return videoDisk(agentImport).getStream(key)
}

// The same access-controlled endpoint serves bundled fixtures and private R2 objects.
// Stream the requested bytes, including when the browser seeks near the end of a video.
export async function openVideoAsset(path: string, agentImport: boolean, range?: string) {
  const key = objectKey(path, agentImport)
  const bundled = bundledPath(key, agentImport)
  const match = range?.match(/^bytes=(\d*)-(\d*)$/)
  const requested = match && (match[1] || match[2]) ? match : null
  if (bundled) {
    const file = await open(bundled, 'r').catch((error) => {
      if (error.code !== 'ENOENT') throw error
      return null
    })
    if (file) {
      try {
        const { size } = await file.stat()
        if (!requested) return { stream: file.createReadStream(), length: size, range: null }
        const start = requested[1] ? Number(requested[1]) : Math.max(0, size - Number(requested[2]))
        const end =
          requested[1] && requested[2] ? Math.min(size - 1, Number(requested[2])) : size - 1
        if (start > end) {
          await file.close()
          return { stream: null, length: 0, range: 'bytes */' + size }
        }
        return {
          stream: file.createReadStream({ start, end }),
          length: end - start + 1,
          range: `bytes ${start}-${end}/${size}`,
        }
      } catch (error) {
        await file.close()
        throw error
      }
    }
  }

  const disk = videoDisk(agentImport)
  const signed = await disk.getSignedUrl(key, { expiresIn: '2 mins' })
  const upstream = await fetch(signed, {
    headers: requested ? { Range: requested[0] } : {},
    redirect: 'error',
  })
  // Deletion can remove the file after the access check and before this read.
  if (upstream.status === 404) {
    await upstream.body?.cancel()
    return null
  }
  if (upstream.status === 416) {
    await upstream.body?.cancel()
    const { contentLength: size } = await disk.getMetaData(key)
    return { stream: null, length: 0, range: 'bytes */' + size }
  }
  if (!upstream.ok || !upstream.body || !upstream.headers.has('content-length')) {
    await upstream.body?.cancel()
    throw new Error('Video storage read failed')
  }
  return {
    stream: Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream<Uint8Array>),
    length: Number(upstream.headers.get('content-length')),
    range: upstream.headers.get('content-range'),
  }
}
