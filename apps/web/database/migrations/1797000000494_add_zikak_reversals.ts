import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    // Keep every original entry and receipt. Only a linked reversal can be negative.
    this.schema.raw(`
      ALTER TABLE zikak_ledger
        ADD COLUMN reverses uuid UNIQUE REFERENCES zikak_ledger(reference),
        DROP CONSTRAINT zikak_ledger_amount_check,
        ADD CONSTRAINT zikak_ledger_signed_amount CHECK (
          (reverses IS NULL AND amount > 0) OR
          (reverses IS NOT NULL AND reverses <> reference AND amount < 0
           AND reason IN ('meme_removed', 'comment_removed'))
        );
    `)
  }

  async down() {
    // Refuse to roll back over an existing withdrawal instead of erasing its history.
    this.schema.raw(`
      ALTER TABLE zikak_ledger ADD CONSTRAINT zikak_ledger_amount_check CHECK (amount > 0);
      ALTER TABLE zikak_ledger DROP CONSTRAINT zikak_ledger_signed_amount, DROP COLUMN reverses;
    `)
  }
}
