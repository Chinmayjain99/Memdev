import type { MigrationBuilder } from 'node-pg-migrate';

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    CREATE TABLE privacy_settings (
      user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      enabled_categories text[] NOT NULL DEFAULT ARRAY[
        'banking','investments','payments','ai_platforms','government','applications','sensitive_forms'
      ],
      custom_blocked_domains text[] NOT NULL DEFAULT '{}',
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT privacy_settings_categories_valid CHECK (
        enabled_categories <@ ARRAY['banking','investments','payments','ai_platforms','government','applications','sensitive_forms']::text[]
        AND array_position(enabled_categories, NULL) IS NULL
      ),
      CONSTRAINT privacy_settings_domains_no_null CHECK (array_position(custom_blocked_domains, NULL) IS NULL)
    );
  `);
}

export function down(pgm: MigrationBuilder): void {
  pgm.dropTable('privacy_settings');
}
