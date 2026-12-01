import { describe, expect, it, vi } from 'vitest';
import { checkCaptureUrl } from './blocked-sites';
import { makeCaptureDraft, parseTags, saveCaptureAndClearSelection } from './capture';
import { extractReadableSelection, hasSensitiveFormContext } from './selection';
import { defaultPrivacySettings } from '@memdev/contracts';

function selectFixture(markup: string): string {
  document.body.innerHTML = markup;
  const range = document.createRange();
  range.selectNodeContents(document.querySelector('#fixture')!);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  return extractReadableSelection(selection);
}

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
    expect(checkCaptureUrl('https://private.example.test', { ...defaultPrivacySettings, customBlockedDomains: ['example.test'] }))
      .toMatchObject({ allowed: false, reason: 'blocked_domain', domain: 'private.example.test' });
  });

  it('deduplicates tags without changing their order', () => {
    expect(parseTags('typescript, api, typescript,, api ')).toEqual(['typescript', 'api']);
  });

  it('keeps a simple paragraph selection readable', () => {
    expect(selectFixture('<div id="fixture"><p>A readable paragraph.</p></div>')).toBe('A readable paragraph.');
  });

  it('preserves paragraph boundaries, headings, links and lists', () => {
    expect(selectFixture('<div id="fixture"><h2>Heading</h2><p>First <a href="https://example.test">linked phrase</a>.</p><p>Second paragraph.</p><ul><li>One</li><li>Two</li></ul></div>'))
      .toBe('Heading\n\nFirst linked phrase.\n\nSecond paragraph.\n\nOne\n\nTwo');
  });

  it('removes images, image URLs and UI controls while retaining surrounding text', () => {
    expect(selectFixture('<div id="fixture"><p>Before<img src="https://example.test/photo.jpg" alt="irrelevant alt text"><a href="https://example.test/photo.jpg">https://example.test/photo.jpg</a> https://example.test/inline.png after.</p><button>Button clutter</button><nav>Menu clutter</nav><p>Keep this.</p></div>'))
      .toBe('Before after.\n\nKeep this.');
  });

  it('keeps text in document order across a large, mixed selection', () => {
    expect(selectFixture('<div id="fixture"><section><h1>One</h1><p>Alpha</p><img alt="diagram"><p>Beta<br>continued</p></section><section><h2>Two</h2><ol><li>First</li><li>Second</li></ol><a href="https://example.test/page">Useful link</a></section><aside><button>Ignore</button></aside></div>'))
      .toBe('One\n\nAlpha\n\nBeta\ncontinued\n\nTwo\n\nFirst\n\nSecond\n\nUseful link');
  });

  it('clears text selection only after save succeeds', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const clearSelection = vi.fn().mockResolvedValue(undefined);
    await saveCaptureAndClearSelection('text', 7, save, clearSelection);
    expect(save).toHaveBeenCalledOnce();
    expect(clearSelection).toHaveBeenCalledWith(7);

    clearSelection.mockClear();
    await expect(saveCaptureAndClearSelection('text', 7, () => Promise.reject(new Error('save failed')), clearSelection))
      .rejects.toThrow('save failed');
    expect(clearSelection).not.toHaveBeenCalled();
  });

  it('does not clear page selection for URL captures', async () => {
    const clearSelection = vi.fn().mockResolvedValue(undefined);
    await saveCaptureAndClearSelection('url', 7, async () => undefined, clearSelection);
    expect(clearSelection).not.toHaveBeenCalled();
  });

  it('conservatively detects sensitive application context without reading form values', () => {
    document.body.innerHTML = '<form action="/job-application"><label>Resume upload<input name="resume" value="private value"></label></form>';
    expect(hasSensitiveFormContext(document)).toBe(true);
    document.body.innerHTML = '<form><label>Search<input name="query" value="private value"></label></form>';
    expect(hasSensitiveFormContext(document)).toBe(false);
  });
});
