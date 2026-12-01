import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultPrivacySettings } from '@memdev/contracts';
import { currentUser, getPrivacySettings } from './api';

afterEach(() => vi.unstubAllGlobals());

function stubChrome(values: Record<string, unknown>) {
  vi.stubGlobal('chrome', {
    storage: { local: {
      get: vi.fn(async (keys?: string | string[]) => {
        const requested = typeof keys === 'string' ? [keys] : keys ?? Object.keys(values);
        return Object.fromEntries(requested.filter((key) => key in values).map((key) => [key, values[key]]));
      }),
      set: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
    } },
    permissions: { contains: vi.fn(async () => true) },
  });
}

describe('extension privacy settings availability', () => {
  it('uses cached verified identity and conservative cached preferences when offline', async () => {
    const ownerId = crypto.randomUUID();
    stubChrome({
      apiBaseUrl: 'http://localhost:4000',
      verifiedUserId: ownerId,
      privacySettingsCache: { ownerId, settings: { enabledCategories: ['ai_platforms'], customBlockedDomains: ['private.test'] } },
    });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    expect(await currentUser()).toMatchObject({ id: ownerId });
    expect(await getPrivacySettings(ownerId)).toEqual({
      enabledCategories: defaultPrivacySettings.enabledCategories,
      customBlockedDomains: ['private.test'],
    });
  });

  it('uses conservative defaults if no preferences were cached', async () => {
    stubChrome({ apiBaseUrl: 'http://localhost:4000' });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    expect(await getPrivacySettings(crypto.randomUUID())).toEqual(defaultPrivacySettings);
  });
});
