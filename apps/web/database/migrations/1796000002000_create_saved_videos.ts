import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.createTable('saved_videos', (table) => {
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.uuid('video_id').notNullable().references('id').inTable('videos').onDelete('CASCADE')
      table.timestamp('saved_at', { useTz: true }).notNullable().defaultTo(this.now())
      table.primary(['user_id', 'video_id'])
      table.index(['user_id', 'saved_at'])
    })
  }
  async down() {
    this.schema.dropTable('saved_videos')
  }
}
