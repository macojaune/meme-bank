import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    // No cascading foreign keys. A deleted account, comment or video cannot reopen a claim.
    this.schema.raw(`
      CREATE TABLE zikak_settings (
        singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
        installation_key uuid NOT NULL DEFAULT gen_random_uuid(),
        application_id text
      );
      INSERT INTO zikak_settings DEFAULT VALUES;

      CREATE TABLE zikak_media (
        video_id uuid PRIMARY KEY,
        fingerprint text NOT NULL,
        edited text,
        eligible boolean NOT NULL
      );
      CREATE TABLE zikak_publications (
        fingerprint text PRIMARY KEY,
        video_id uuid NOT NULL,
        original text NOT NULL
      );

      CREATE TABLE zikak_ledger (
        reference uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        contribution text NOT NULL UNIQUE,
        source_id uuid UNIQUE,
        user_id uuid NOT NULL,
        reason text NOT NULL,
        amount integer NOT NULL CHECK (amount > 0),
        occurred_at timestamptz NOT NULL,
        status text NOT NULL DEFAULT 'queued'
          CHECK (status IN ('queued', 'pending', 'retry', 'blocked', 'sent')),
        attempts integer NOT NULL DEFAULT 0,
        next_attempt_at timestamptz NOT NULL DEFAULT now(),
        lease uuid,
        error_code text,
        receipt jsonb
      );
      CREATE INDEX zikak_user ON zikak_ledger (user_id);
      CREATE INDEX zikak_due ON zikak_ledger (next_attempt_at, reference)
        WHERE status IN ('queued', 'pending', 'retry');
      ALTER TABLE users ADD COLUMN verified_email_hash text;
    `)
  }

  async down() {
    this.schema.raw(`
      ALTER TABLE users DROP COLUMN verified_email_hash;
      DROP TABLE zikak_ledger, zikak_publications, zikak_media, zikak_settings;
    `)
  }
}
