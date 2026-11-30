import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('videos', (table) => {
      table.dropForeign(['user_id'])
      table.foreign('user_id').references('users.id').onDelete('SET NULL')
    })
  }

  async down() {
    this.schema.alterTable('videos', (table) => {
      table.dropForeign(['user_id'])
      table.foreign('user_id').references('users.id').onDelete('CASCADE')
    })
  }
}
