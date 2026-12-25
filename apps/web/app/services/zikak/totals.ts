import db from '@adonisjs/lucid/services/db'

export function leaderboard() {
  return db
    .from('users as u')
    .join('zikak_ledger as z', 'z.user_id', 'u.id')
    .select('u.id', 'u.full_name', db.raw('sum(z.amount)::int as zikak'))
    .groupBy('u.id')
    .orderBy('zikak', 'desc')
    .orderBy('u.created_at')
    .orderBy('u.id')
}

export async function totalZikak(userId: string): Promise<number> {
  const row = await db.from('zikak_ledger').where('user_id', userId).sum('amount as total').first()
  return Number(row?.total ?? 0)
}
