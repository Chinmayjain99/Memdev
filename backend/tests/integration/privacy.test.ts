import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { prepareTestDatabase, testConfig, testPool } from './test-db.js';

const app = createApp(testPool, testConfig);
const origin = testConfig.AUTH_WEB_ORIGIN;
const password = 'Correct horse battery staple 4!';
const email = () => `privacy-api-${randomUUID()}@example.test`;
type Account = { id: string; token: string };

async function account(): Promise<Account> {
  const response = await request(app).post('/auth/register').set('Origin', origin).set('X-Memdev-Request', '1')
    .send({ email: email(), password });
  assert.equal(response.status, 201);
  return { id: response.body.user.id as string, token: response.body.accessToken as string };
}

const getSettings = (token: string) => request(app).get('/privacy-settings').set('Authorization', `Bearer ${token}`);
const putSettings = (token: string, body: object) => request(app).put('/privacy-settings').set('Authorization', `Bearer ${token}`).send(body);

before(prepareTestDatabase);
after(async () => { await testPool.query("DELETE FROM users WHERE email LIKE 'privacy-api-%@example.test'"); });

describe('per-user privacy settings API', () => {
  it('requires authentication and returns protective defaults for new users', async () => {
    assert.equal((await request(app).get('/privacy-settings')).status, 401);
    const user = await account();
    const response = await getSettings(user.token);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.enabledCategories, ['banking', 'investments', 'payments', 'ai_platforms', 'government', 'applications', 'sensitive_forms']);
    assert.deepEqual(response.body.customBlockedDomains, []);
  });

  it('persists each user’s category choices and custom domains independently', async () => {
    const [userA, userB] = await Promise.all([account(), account()]);
    const saved = await putSettings(userA.token, { enabledCategories: ['ai_platforms'], customBlockedDomains: ['private.example.test'] });
    assert.equal(saved.status, 200);
    assert.deepEqual((await getSettings(userA.token)).body, {
      enabledCategories: ['ai_platforms'], customBlockedDomains: ['private.example.test'],
    });
    assert.deepEqual((await getSettings(userB.token)).body.enabledCategories,
      ['banking', 'investments', 'payments', 'ai_platforms', 'government', 'applications', 'sensitive_forms']);
  });

  it('rejects invalid categories, URLs, and malformed domains', async () => {
    const user = await account();
    assert.equal((await putSettings(user.token, { enabledCategories: ['unknown'], customBlockedDomains: [] })).status, 400);
    assert.equal((await putSettings(user.token, { enabledCategories: [], customBlockedDomains: ['https://example.test/path'] })).status, 400);
    assert.equal((await putSettings(user.token, { enabledCategories: [], customBlockedDomains: ['bad..example.test'] })).status, 400);
  });
});
