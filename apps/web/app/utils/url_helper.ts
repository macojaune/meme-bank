import { mediaVersion } from '#services/video_access'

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
  const version = video.filePath?.startsWith('videos/edits/') ? '?v=' + mediaVersion(video) : ''
  return `${prefix}/${video.id}/${asset}${version}`
}
