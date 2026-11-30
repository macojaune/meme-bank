export function canManageVideo(ownerId: string | null, userId: string): boolean {
  return ownerId === userId
}

export function canViewVideo(video: { userId: string | null; isPublished: boolean }, userId?: string) {
  return video.isPublished || (userId !== undefined && video.userId === userId)
}
