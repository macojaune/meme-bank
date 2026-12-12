import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.createTable('video_edits', (table) => {
      table.uuid('id').primary()
      table.uuid('video_id').notNullable().references('videos.id').onDelete('CASCADE')
      table.uuid('requester_id').references('users.id').onDelete('SET NULL')
      table.uuid('idempotency_key').notNullable()
      table.unique(['requester_id', 'idempotency_key'])
      table.string('source_version', 64).notNullable()
      table.string('fingerprint', 64).notNullable()
      table.integer('start_ms').notNullable()
      table.integer('end_ms').notNullable()
      table.jsonb('crop').nullable()
      table.integer('cover_ms').nullable()
      table.boolean('private_disk').notNullable()
      table.string('output_path').nullable()
      table.index(['video_id', 'output_path'])
      table.string('status', 16).notNullable().defaultTo('queued')
      table.uuid('processing_token').nullable()
      table.string('error').nullable()
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.timestamp('updated_at', { useTz: true }).notNullable()
    })
    // An outstanding remix must never consume a newer revision of its source.
    this.schema.alterTable('video_remixes', (table) => {
      table.string('source_version', 64).nullable()
    })
  }

  async down() {
    this.schema.alterTable('video_remixes', (table) => table.dropColumn('source_version'))
    this.schema.dropTable('video_edits')
  }
}
