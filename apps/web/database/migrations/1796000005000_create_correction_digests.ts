import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.createTable('correction_digests', (table) => {
      table.uuid('id').primary()
      table.uuid('user_id').notNullable().references('users.id').onDelete('CASCADE')
      table.date('digest_day').notNullable()
      table.unique(['user_id', 'digest_day'])
      table.string('status').notNullable().defaultTo('pending')
      table.timestamp('first_attempt_at', { useTz: true }).nullable()
      table.timestamp('next_attempt_at', { useTz: true }).nullable()
      table.timestamp('sent_at', { useTz: true }).nullable()
      table.index(['status', 'digest_day', 'next_attempt_at'])
    })
    this.schema.createTable('correction_digest_entries', (table) => {
      table.uuid('revision_id').primary().references('video_transcriptions.id').onDelete('CASCADE')
      table.uuid('digest_id').notNullable().references('correction_digests.id').onDelete('CASCADE')
      table.index(['digest_id'])
    })
  }

  async down() {
    this.schema.dropTable('correction_digest_entries')
    this.schema.dropTable('correction_digests')
  }
}
