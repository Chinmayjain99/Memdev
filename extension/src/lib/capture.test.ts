import { describe, expect, it } from 'vitest';
import { checkCaptureUrl } from './blocked-sites';
import { makeCaptureDraft, parseTags } from './capture';

describe('explicit capture validation', () => {
  it('accepts HTTP pages, preserves selected text and derives browser metadata', () => {
    const draft = makeCaptureDraft({ url: 'https://docs.example.dev/guide', title: 'Guide', selectedText: 'exact  selection\n', capturedAt: '2026-11-27T10:00:00Z' },
      { captureType: 'text', title: ' API notes ', manualNote: ' Keep this ', tags: ['typescript'] });
    expect(draft).toMatchObject({ captureType: 'text', selectedText: 'exact  selection\n', title: 'API notes',
      manualNote: 'Keep this', sourceUrl: 'https://docs.example.dev/guide', pageTitle: 'Guide', domain: 'docs.example.dev' });
  });

  it('rejects empty selections, unsupported schemes, credential URLs and blocked subdomains', () => {
    expect(() => makeCaptureDraft({ url: 'https://example.com', title: '', selectedText: '  ', capturedAt: new Date().toISOString() }, { captureType: 'text' })).toThrow();
    expect(checkCaptureUrl('chrome://settings').allowed).toBe(false);
    expect(checkCaptureUrl('http://192.168.1.1/login')).toMatchObject({ allowed: false, reason: 'blocked_domain' });
    expect(checkCaptureUrl('http://localhost:4000')).toMatchObject({ allowed: false, reason: 'blocked_domain' });
    expect(checkCaptureUrl('https://user:pass@example.com').allowed).toBe(false);
    expect(checkCaptureUrl('https://login.chase.com/path')).toMatchObject({ allowed: false, reason: 'blocked_domain' });
    expect(checkCaptureUrl('https://chase.com.attacker.test').allowed).toBe(true);
    expect(checkCaptureUrl('https://private.example.test', ['example.test'])).toMatchObject({ allowed: false, reason: 'blocked_domain' });
  });

  it('deduplicates tags without changing their order', () => {
    expect(parseTags('typescript, api, typescript,, api ')).toEqual(['typescript', 'api']);
  });
});
