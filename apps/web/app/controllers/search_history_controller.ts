import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import vine from '@vinejs/vine'

const termInput = vine.compile(
  vine.object({ term: vine.string().trim().minLength(2).maxLength(120) })
)

async function suggestions(userId: string) {
  const [recent, trending] = await Promise.all([
    db
      .from('member_searches')
      .where('user_id', userId)
      .orderBy('searched_at', 'desc')
      .limit(8)
      .select('term'),
    // Only display catalog labels already attached to published videos. Personal
    // search text and terms used by a single account stay in that account's history.
    db.rawQuery(`select min(c.name) as term from member_searches s
      join categories c on lower(c.name) = s.term and c.is_active
      where s.searched_at >= now() - interval '7 days'
      and exists (select 1 from video_categories vc join videos v on v.id=vc.video_id
        where vc.category_id=c.id and v.is_published)
      group by s.term having count(distinct s.user_id) >= 2
      order by count(distinct s.user_id) desc, max(s.searched_at) desc, s.term limit 6`),
  ])
  return {
    recent: recent.map((row) => row.term),
    trending: trending.rows.map((row: { term: string }) => row.term),
  }
}

export default class SearchHistoryController {
  async index({ auth, response }: HttpContext) {
    response.header('Cache-Control', 'private, no-store')
    return suggestions(auth.user!.id)
  }

  async store({ auth, request, response }: HttpContext) {
    const { term } = await request.validateUsing(termInput)
    if (term.includes('\u0000')) return response.unprocessableEntity()
    const userId = auth.user!.id
    await db.transaction(async (trx) => {
      await trx.from('users').where('id', userId).forUpdate().firstOrFail()
      await trx.rawQuery(
        `insert into member_searches (user_id,term,searched_at) values (?,lower(?),now())
        on conflict (user_id,term) do update set searched_at=excluded.searched_at`,
        [userId, term]
      )
      await trx.rawQuery(
        `delete from member_searches where user_id=? and term in
        (select term from member_searches where user_id=? order by searched_at desc,term offset 20)`,
        [userId, userId]
      )
    })
    response.header('Cache-Control', 'private, no-store')
    return suggestions(userId)
  }
  async destroy({ auth, response }: HttpContext) {
    await db.from('member_searches').where('user_id', auth.user!.id).delete()
    return response.noContent()
  }
}
