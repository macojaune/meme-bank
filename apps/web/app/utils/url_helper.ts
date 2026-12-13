import { coverVersion, mediaVersion } from '#services/video_access'

type VideoAssets = { id: string; filePath: string; thumbnailPath: string | null }

export function videoAssetUrl(
  video: VideoAssets,
  asset: 'media' | 'thumbnail',
  audience: 'member' | 'preview' = 'member'
) {
  if (!(asset === 'media' ? video.filePath : video.thumbnailPath)) return null
  const prefix = audience === 'preview' ? '/preview' : '/api/v1/videos'
  // Browsers can reuse a previous media buffer when a new video element has
  // the same src, even with no-store. Only change the URL for rendered edits.
  if (asset === 'thumbnail' && video.thumbnailPath?.startsWith('thumbnails/covers/')) {
    return `${prefix}/${video.id}/${asset}?v=${coverVersion(video)}`
  }
  const version = video.filePath?.startsWith('videos/edits/') ? '?v=' + mediaVersion(video) : ''
  return `${prefix}/${video.id}/${asset}${version}`
}
