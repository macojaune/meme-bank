import db from '@adonisjs/lucid/services/db'
import type Video from '#models/video'
import { videoAssetUrl } from '#utils/url_helper'
import type { VideoVersion } from '../../shared/video_version.js'

type Row = Omit<VideoVersion, 'author'> & {
  authorId: string | null
  authorName: string | null
  filePath: string
}

/**
 * Apply the same published-or-owner rule as canViewVideo on BOTH traversals.
 * A hidden ancestor cuts the branch. Never return the raw parent FK, even on
 * the topmost visible row. A deleted source leaves a remix record (SET NULL).
 */
export async function videoLineage(video: Video, userId: string): Promise<VideoVersion[]> {
  const { rows }: { rows: Row[] } = await (video.$trx ?? db).rawQuery(
    `WITH RECURSIVE visible AS NOT MATERIALIZED (
       SELECT id, remixed_from_video_id AS parent FROM videos
       WHERE is_published OR user_id = ?
     ), ancestors AS (
       SELECT id, parent, ARRAY[id] AS path FROM visible WHERE id = ?
       UNION ALL
       SELECT p.id, p.parent, a.path || p.id
       FROM ancestors a JOIN visible p ON p.id = a.parent
       WHERE NOT p.id = ANY(a.path)
     ), family AS (
       (SELECT id, NULL::uuid AS parent, ARRAY[id] AS path
        FROM ancestors ORDER BY cardinality(path) DESC LIMIT 1)
       UNION ALL
       SELECT c.id, f.id, f.path || c.id
       FROM family f JOIN visible c ON c.parent = f.id
       WHERE NOT c.id = ANY(f.path)
     )
     SELECT v.id, v.title, f.parent AS "parentId", cardinality(f.path) - 1 AS depth,
            v.remixed_from_video_id IS NOT NULL OR r.video_id IS NOT NULL AS "isRemix",
            v.is_published AS "isPublished", v.thumbnail_path AS "thumbnailPath",
            v.file_path AS "filePath", v.duration_seconds AS "durationSeconds",
            u.id AS "authorId", coalesce(nullif(p.display_name, ''), nullif(u.full_name, '')) AS "authorName"
     FROM family f JOIN videos v ON v.id = f.id
     LEFT JOIN video_remixes r ON r.video_id = f.id
     LEFT JOIN users u ON u.id = v.user_id
     LEFT JOIN user_profiles p ON p.user_id = u.id
     ORDER BY f.path`,
    [userId, video.id]
  )

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    depth: row.depth,
    parentId: row.parentId,
    isRemix: row.isRemix,
    isPublished: row.isPublished,
    thumbnailPath: videoAssetUrl(row, 'thumbnail'),
    durationSeconds: row.durationSeconds && row.durationSeconds > 0 ? row.durationSeconds : null,
    author: row.authorId ? { id: row.authorId, name: row.authorName || 'Membre' } : null,
  }))
}
