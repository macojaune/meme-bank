import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.createTable('member_searches', (table) => {
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.string('term', 120).notNullable()
      table.timestamp('searched_at', { useTz: true }).notNullable()
      table.primary(['user_id', 'term'])
      table.index(['user_id', 'searched_at'])
      table.index(['searched_at'])
    })
  }
  async down() {
    this.schema.dropTable('member_searches')
  }
}
