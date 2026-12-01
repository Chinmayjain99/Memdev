import { describe, expect, it } from 'vitest';
import { defaultPrivacySettings, privacyCategoryDefinitions } from '@memdev/contracts';
import { checkCaptureUrl, conservativePrivacySettings, matchesDomain, normalizeDomain } from './blocked-sites';

describe('privacy protection rules', () => {
  it('enables protection categories by default, including AI, banking, and investments', () => {
    expect(defaultPrivacySettings.enabledCategories).toEqual(privacyCategoryDefinitions.map((category) => category.id));
    expect(checkCaptureUrl('https://chatgpt.com/').allowed).toBe(false);
    expect(checkCaptureUrl('https://online.wellsfargo.com/').allowed).toBe(false);
    expect(checkCaptureUrl('https://trade.robinhood.com/').allowed).toBe(false);
  });

  it('can disable a category without disabling other categories', () => {
    const settings = { ...defaultPrivacySettings, enabledCategories: defaultPrivacySettings.enabledCategories.filter((category) => category !== 'ai_platforms') };
    expect(checkCaptureUrl('https://chatgpt.com/', settings).allowed).toBe(true);
    expect(checkCaptureUrl('https://paypal.com/', settings).allowed).toBe(false);
  });

  it('matches category and custom domains only at hostname boundaries', () => {
    expect(checkCaptureUrl('https://chase.com.attacker.test/').allowed).toBe(true);
    expect(checkCaptureUrl('https://mychase.com/').allowed).toBe(true);
    const custom = { ...defaultPrivacySettings, customBlockedDomains: ['example.com'] };
    expect(checkCaptureUrl('https://sub.example.com/', custom)).toMatchObject({ allowed: false, domain: 'sub.example.com' });
    expect(checkCaptureUrl('https://example.com.attacker.test/', custom).allowed).toBe(true);
    expect(matchesDomain('sub.example.com', 'example.com')).toBe(true);
    expect(matchesDomain('notexample.com', 'example.com')).toBe(false);
  });

  it('validates custom hostnames and uses stricter defaults when settings are unavailable', () => {
    expect(normalizeDomain(' Private.Example.com ')).toBe('private.example.com');
    expect(normalizeDomain('https://example.com/path')).toBeNull();
    expect(normalizeDomain('bad..example.com')).toBeNull();
    expect(conservativePrivacySettings({ enabledCategories: [], customBlockedDomains: ['custom.test'] }))
      .toMatchObject({ enabledCategories: defaultPrivacySettings.enabledCategories, customBlockedDomains: ['custom.test'] });
  });
});
