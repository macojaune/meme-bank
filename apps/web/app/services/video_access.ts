import { createHash } from 'node:crypto'
import type User from '#models/user'
import type Video from '#models/video'

// A successful render always uses a new object key. Metadata edits leave it unchanged.
export function mediaVersion(video: Pick<Video, 'filePath'>) {
  return createHash('sha256').update(video.filePath).digest('hex')
}

// A new cover must invalidate stale cover selections without changing the player URL.
export function coverVersion(video: Pick<Video, 'filePath' | 'thumbnailPath'>) {
  return createHash('sha256')
    .update(JSON.stringify([video.filePath, video.thumbnailPath]))
    .digest('hex')
}

type VideoAccess = Pick<Video, 'userId' | 'isPublished'>

export function canManageVideo(video: VideoAccess, user: Pick<User, 'id' | 'isAdmin'>): boolean {
  return video.userId === user.id || (user.isAdmin === true && video.isPublished === true)
}

export function canViewVideo(video: VideoAccess, userId?: string) {
  return video.isPublished || (userId !== undefined && video.userId === userId)
}
