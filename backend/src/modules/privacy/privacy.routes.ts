import { Router } from 'express';
import type { Pool } from 'pg';
import type { AppConfig } from '../../config/env.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { privacySettingsSchema } from '@memdev/contracts';
import { getPrivacySettings, savePrivacySettings } from './privacy.repository.js';

export function createPrivacyRouter(pool: Pool, config: AppConfig): Router {
  const router = Router();
  router.use(requireAuth(config));
  router.get('/', async (request, response, next) => {
    const userId = request.auth?.id;
    if (!userId) { response.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }); return; }
    try { response.json(await getPrivacySettings(pool, userId)); }
    catch (error) { next(error); }
  });
  router.put('/', async (request, response, next) => {
    const userId = request.auth?.id;
    if (!userId) { response.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }); return; }
    const input = privacySettingsSchema.safeParse(request.body);
    if (!input.success) {
      response.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid privacy settings' } });
      return;
    }
    try { response.json(await savePrivacySettings(pool, userId, input.data)); }
    catch (error) { next(error); }
  });
  return router;
}
