export const collectionPaths = {
  videos: '/dashboard',
  remixes: '/dashboard?tab=remixes',
  drafts: '/dashboard?tab=drafts',
  favorites: '/dashboard?tab=favorites',
} as const

export type CollectionTab = keyof typeof collectionPaths

export function isCollectionTab(value: unknown): value is CollectionTab {
  return typeof value === 'string' && Object.hasOwn(collectionPaths, value)
}
