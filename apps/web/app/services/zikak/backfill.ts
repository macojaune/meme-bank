import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import Video from '#models/video'
import Comment from '#models/comment'
import {
  activateAccount,
  eligible,
  legacyFingerprint,
  recordComment,
  recordPublication,
  type Summary,
} from './ledger.js'

// Read historical objects outside the transaction. Recheck object paths under
// lock so a concurrent edit cannot attach a fingerprint to the wrong version.
export async function backfill(apply = false) {
  const unknown = await Video.query()
    .where('is_published', true)
    .whereNotIn('id', db.from('zikak_media').select('video_id'))
  const files = new Map<string, { path: string; fingerprint: string | null }>()
  for (const video of unknown) {
    files.set(video.id, { path: video.filePath, fingerprint: await legacyFingerprint(video) })
  }

  const summary: Summary = { entries: 0, zikak: 0, byReason: {}, unavailable: 0 }
  const trx = await db.transaction()
  try {
    const users = await User.query({ client: trx }).orderBy('created_at').orderBy('id')
    const members = new Map(users.filter(eligible).map((user) => [user.id, user]))
    for (const user of members.values()) await activateAccount(trx, user, summary)

    const videos = await Video.query({ client: trx })
      .where('is_published', true)
      .orderBy('created_at')
      .orderBy('id')
      .forUpdate()
    for (const video of videos) {
      const file = files.get(video.id)
      await recordPublication(
        trx,
        video,
        summary,
        file?.path === video.filePath ? file.fingerprint : null
      )
    }

    const comments = await Comment.query({ client: trx })
      .distinctOn(['user_id', 'video_id'])
      .select('*')
      .orderBy('user_id')
      .orderBy('video_id')
      .orderBy('created_at')
      .orderBy('id')
    comments.sort((a, b) => a.createdAt.toMillis() - b.createdAt.toMillis())
    for (const comment of comments) {
      const user = members.get(comment.userId)
      if (!user || comment.isHidden) continue
      const video = await Video.query({ client: trx })
        .where('id', comment.videoId)
        .forUpdate()
        .first()
      if (video) await recordComment(trx, video, user, comment, summary)
    }

    if (apply) await trx.commit()
    else await trx.rollback()
    return {
      dryRun: !apply,
      accounts: members.size,
      excludedAccounts: users.length - members.size,
      published: videos.length,
      ...summary,
    }
  } catch (error) {
    await trx.rollback()
    throw error
  }
}
