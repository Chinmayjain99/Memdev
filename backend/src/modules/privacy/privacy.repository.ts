import type { Pool } from 'pg';
import { defaultPrivacySettings, privacySettingsSchema, type PrivacySettings } from '@memdev/contracts';

type PrivacySettingsRow = { enabledCategories: string[]; customBlockedDomains: string[] };

export async function getPrivacySettings(pool: Pool, userId: string): Promise<PrivacySettings> {
  const result = await pool.query<PrivacySettingsRow>(
    `SELECT enabled_categories AS "enabledCategories", custom_blocked_domains AS "customBlockedDomains"
     FROM privacy_settings WHERE user_id=$1`, [userId]);
  return privacySettingsSchema.parse(result.rows[0] ?? defaultPrivacySettings);
}

export async function savePrivacySettings(pool: Pool, userId: string, settings: PrivacySettings): Promise<PrivacySettings> {
  const result = await pool.query<PrivacySettingsRow>(
    `INSERT INTO privacy_settings (user_id,enabled_categories,custom_blocked_domains)
     VALUES ($1,$2,$3)
     ON CONFLICT (user_id) DO UPDATE SET enabled_categories=EXCLUDED.enabled_categories,
       custom_blocked_domains=EXCLUDED.custom_blocked_domains,updated_at=now()
     RETURNING enabled_categories AS "enabledCategories", custom_blocked_domains AS "customBlockedDomains"`,
    [userId, settings.enabledCategories, settings.customBlockedDomains]);
  const saved = result.rows[0];
  if (!saved) throw new Error('Privacy settings save returned no row');
  return privacySettingsSchema.parse(saved);
}
