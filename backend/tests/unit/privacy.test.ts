import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import type { Pool } from 'pg';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { parseConfig } from '../../src/config/env.js';
import { signAccessToken } from '../../src/modules/auth/auth.tokens.js';

const config = parseConfig({ AUTH_JWT_SECRET: 'unit-test-secret-that-is-more-than-32-characters' });
const ownerId = randomUUID();
const settings = { enabledCategories: ['ai_platforms'], customBlockedDomains: ['private.example.test'] };

function makeApp() {
  const query = async (sql: string, values: unknown[] = []) => {
    if (sql.includes('INSERT INTO privacy_settings')) {
      assert.equal(values[0], ownerId);
      return { rows: [{ enabledCategories: settings.enabledCategories, customBlockedDomains: settings.customBlockedDomains }] };
    }
    assert.equal(values[0], ownerId);
    return { rows: [settings] };
  };
  return createApp({ query } as unknown as Pool, config);
}

describe('privacy settings authorization and validation', () => {
  it('requires an access token and scopes preference queries to its verified subject', async () => {
    const app = makeApp();
    assert.equal((await request(app).get('/privacy-settings')).status, 401);
    const token = await signAccessToken(ownerId, config);
    const response = await request(app).get('/privacy-settings').set('Authorization', `Bearer ${token}`);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, settings);
  });

  it('validates and persists preferences for the authenticated user', async () => {
    const app = makeApp();
    const token = await signAccessToken(ownerId, config);
    const response = await request(app).put('/privacy-settings').set('Authorization', `Bearer ${token}`).send(settings);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, settings);
    const invalid = await request(app).put('/privacy-settings').set('Authorization', `Bearer ${token}`)
      .send({ enabledCategories: ['not-a-category'], customBlockedDomains: [] });
    assert.equal(invalid.status, 400);
  });
});
