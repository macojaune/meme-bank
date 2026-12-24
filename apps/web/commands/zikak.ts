import { BaseCommand, args, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'
import db from '@adonisjs/lucid/services/db'
import { backfill } from '#services/zikak/backfill'

export default class Zikak extends BaseCommand {
  static commandName = 'zikak'
  static description = 'État, rattrapage et reprise des envois ZIKAK (JSON)'
  static options: CommandOptions = { startApp: true }

  @args.string({ description: 'status, backfill ou retry' })
  declare action: string

  @flags.boolean({ description: 'Simuler sans enregistrer (par défaut)' })
  declare dryRun: boolean

  @flags.boolean({ description: 'Enregistrer les changements dans la base confirmée' })
  declare apply: boolean

  @flags.string({ description: 'Nom exact de la base pour --apply' })
  declare target?: string

  async run() {
    try {
      const {
        rows: [{ target }],
      } = await db.rawQuery('select current_database() as target')
      if (
        !['status', 'backfill', 'retry'].includes(this.action) ||
        (this.apply && (this.dryRun || this.action === 'status' || target !== this.target))
      ) {
        this.exitCode = 1
        console.log(
          JSON.stringify({ target, error: 'Action invalide ou base non confirmée pour --apply' })
        )
        return
      }
      const result = await this.executeAction()
      console.log(JSON.stringify({ target, ...result }))
    } catch {
      this.exitCode = 1
      console.log(JSON.stringify({ error: 'Échec de la commande ZIKAK' }))
    }
  }

  private async executeAction() {
    if (this.action === 'backfill') return backfill(Boolean(this.apply))
    if (this.action === 'retry') {
      const rows = db.from('zikak_ledger').where('status', 'blocked')
      // Retain attempts so the worker checks the receipt before any replay.
      if (!this.apply) {
        const result = await rows.count('* as total').first()
        return { dryRun: true, retry: Number(result?.total ?? 0) }
      }
      const retry = await rows.update({
        status: 'retry',
        next_attempt_at: new Date(),
        error_code: null,
      })
      return { dryRun: false, retry }
    }
    const states = await db
      .from('zikak_ledger')
      .select('status', 'error_code')
      .select(db.raw('count(*)::int as entries, sum(amount)::int as zikak'))
      .groupBy('status', 'error_code')
      .orderBy('status')
    return { enabled: process.env.ZIKAK_SYNC_ENABLED === 'true', states }
  }
}
