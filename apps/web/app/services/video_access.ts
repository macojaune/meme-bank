import type User from '#models/user'
import type Video from '#models/video'

type VideoAccess = Pick<Video, 'userId' | 'isPublished'>

export function canManageVideo(video: VideoAccess, user: Pick<User, 'id' | 'isAdmin'>): boolean {
  return video.userId === user.id || (user.isAdmin === true && video.isPublished === true)
}

export function canViewVideo(video: VideoAccess, userId?: string) {
  return video.isPublished || (userId !== undefined && video.userId === userId)
}
