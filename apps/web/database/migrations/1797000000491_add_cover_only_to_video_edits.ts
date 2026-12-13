import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('video_edits', (table) => {
      table.boolean('cover_only').notNullable().defaultTo(false)
    })
  }

  async down() {
    this.schema.alterTable('video_edits', (table) => table.dropColumn('cover_only'))
  }
}
