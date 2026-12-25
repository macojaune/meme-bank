import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { leaderboard, totalZikak } from '#services/zikak/totals'

export default class LeaderboardController {
  async index({ request, response }: HttpContext) {
    const page = Number(request.input('page', 1))
    const limit = Number(request.input('limit', 20))
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(page) || page < 1) {
      return response.badRequest()
    }
    const users = await db
      .from(leaderboard().as('ranked'))
      .orderBy('zikak', 'desc')
      .orderBy('id')
      .paginate(page, limit)
    return response.ok({
      data: users.all().map((user, index) => ({
        rank: (users.currentPage - 1) * users.perPage + index + 1,
        id: user.id,
        fullName: user.full_name,
        zikak: user.zikak,
      })),
      meta: users.getMeta(),
    })
  }

  async me({ auth, response }: HttpContext) {
    if (!auth.user) return response.unauthorized({ error: 'Authentication required' })
    const zikak = await totalZikak(auth.user.id)
    const result = await db
      .from(leaderboard().as('ranked'))
      .select(
        db.raw('count(*) filter (where zikak > ?)::int + 1 as rank, count(*)::int as total', [
          zikak,
        ])
      )
      .firstOrFail()
    return response.ok({ data: { rank: result.rank, totalRankedUsers: result.total, zikak } })
  }
}
