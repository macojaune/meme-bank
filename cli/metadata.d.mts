export type VideoMetadata = {
  region?: string
  description?: string
  persons: string[]
  categories: string[]
}

export const regions: string[]
export function validateMetadata(input: {
  region?: unknown
  description?: unknown
  persons?: unknown
  categories?: unknown
}):
  | VideoMetadata
  | { error: 'invalid_region' | 'invalid_description' | 'invalid_persons' | 'invalid_categories' }
export function canonicalMetadata(metadata: VideoMetadata): Partial<VideoMetadata>
