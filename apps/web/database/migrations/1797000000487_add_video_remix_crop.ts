import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('video_remixes', (table) => {
      table.jsonb('crop').nullable()
      table
        .integer('cover_ms')
        .nullable()
        .comment('Absolute source timestamp in [start_ms, end_ms)')
    })
  }

  async down() {
    this.schema.alterTable('video_remixes', (table) => {
      table.dropColumn('crop')
      table.dropColumn('cover_ms')
    })
  }
}
