/** A depth-first row of the family visible to the requesting member. */
export interface VideoVersion {
  id: string
  title: string
  parentId: string | null
  depth: number
  isRemix: boolean
  isPublished: boolean
  thumbnailPath: string | null
  durationSeconds: number | null
  author: { id: string; name: string } | null
}
