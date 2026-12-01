import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultPrivacySettings, type Memory } from '@memdev/contracts';

vi.mock('../services/api', () => ({
  bootstrap: vi.fn(), currentUser: vi.fn(), getPrivacySettings: vi.fn(), pullChanges: vi.fn(), pushMutations: vi.fn(),
  ExtensionApiError: class ExtensionApiError extends Error { constructor(readonly status: number, message: string) { super(message); } },
}));

import { bootstrap, currentUser, getPrivacySettings, pullChanges, pushMutations, ExtensionApiError } from '../services/api';
import { getCursor, listQueue, saveCapture } from '../storage/database';
import { syncNow } from './engine';

let owner: string;
const blankPage = { memories: [], tombstones: [], cursor: '5', nextPageToken: null, hasMore: false };
const blankChanges = { changes: [], nextCursor: '5', hasMore: false };

function memory(id: string, version = 1): Memory {
  return { id, captureType: 'text', title: 'Server', selectedText: 'server value', manualNote: null, sourceUrl: 'https://example.com/',
    pageTitle: null, domain: 'example.com', tags: [], topic: null, language: null, isCode: false, codeLanguage: null,
    clientCreatedAt: null, createdAt: '2026-11-27T10:00:00Z', updatedAt: '2026-11-27T10:00:00Z',
    lastRevisitedAt: null, revisitCount: 0, version };
}

beforeEach(() => {
  owner = crypto.randomUUID();
  vi.mocked(currentUser).mockResolvedValue({ id: owner, email: 'person@example.com', displayName: null });
  vi.mocked(getPrivacySettings).mockResolvedValue(defaultPrivacySettings);
  vi.mocked(bootstrap).mockResolvedValue(blankPage);
  vi.mocked(pullChanges).mockResolvedValue(blankChanges);
  vi.mocked(pushMutations).mockResolvedValue({ results: [] });
});

describe('offline sync engine', () => {
  it('resumes paginated bootstrap and saves the fixed boundary only on the final snapshot page', async () => {
    vi.mocked(bootstrap).mockResolvedValueOnce({ ...blankPage, nextPageToken: 'page-2', hasMore: true })
      .mockResolvedValueOnce(blankPage);
    const result = await syncNow(owner);
    expect(bootstrap).toHaveBeenNthCalledWith(1, undefined);
    expect(bootstrap).toHaveBeenNthCalledWith(2, 'page-2');
    expect(await getCursor(owner)).toBe('5');
    expect(result.moreWork).toBe(false);
  });

  it('blocks a queued sensitive-site capture before it reaches the sync API', async () => {
    await saveCapture(owner, { captureType: 'url', sourceUrl: 'https://secure.chase.com/login' });
    await syncNow(owner);
    expect(pushMutations).not.toHaveBeenCalled();
    expect((await listQueue(owner))[0]?.state).toBe('blocked');
  });

  it('applies the AI protection category before transmitting queued memories', async () => {
    await saveCapture(owner, { captureType: 'text', selectedText: 'private prompt', sourceUrl: 'https://chatgpt.com/' });
    await syncNow(owner);
    expect(pushMutations).not.toHaveBeenCalled();
    expect((await listQueue(owner))[0]?.state).toBe('blocked');
  });

  it('processes applied and conflicting item results independently', async () => {
    const firstId = await saveCapture(owner, { captureType: 'text', selectedText: 'local one', sourceUrl: 'https://example.com/one' });
    const secondId = await saveCapture(owner, { captureType: 'text', selectedText: 'local two', sourceUrl: 'https://example.com/two' });
    vi.mocked(pushMutations).mockImplementation(async (mutations) => ({ results: mutations.map((mutation) => mutation.memoryId === firstId
      ? { mutationId: mutation.mutationId, status: 'applied' as const, version: 1, cursor: '6', memory: memory(mutation.memoryId) }
      : { mutationId: mutation.mutationId, status: 'conflict' as const, code: 'VERSION_CONFLICT', version: 2,
        baseVersion: 1, memory: memory(mutation.memoryId, 2) }) }));
    await syncNow(owner);
    const queue = await listQueue(owner);
    expect(queue.find((item) => item.mutation.memoryId === firstId)).toBeUndefined();
    expect(queue.find((item) => item.mutation.memoryId === secondId)?.state).toBe('conflict');
  });

  it('keeps a stable mutation ID and delays a transient retry', async () => {
    const id = await saveCapture(owner, { captureType: 'text', selectedText: 'retry me', sourceUrl: 'https://example.com/' });
    const before = (await listQueue(owner))[0]!;
    vi.mocked(pushMutations).mockRejectedValue(new ExtensionApiError(0, 'offline'));
    const result = await syncNow(owner);
    const after = (await listQueue(owner)).find((item) => item.mutation.memoryId === id)!;
    expect(result.moreWork).toBe(true);
    expect(after.mutation.mutationId).toBe(before.mutation.mutationId);
    expect(after.attempts).toBe(1);
    expect(after.nextAttemptAt).toBeGreaterThan(Date.now());
  });

  it('stores an interrupted bootstrap token and resumes from that page', async () => {
    const tokenPages = Array.from({ length: 20 }, (_, index) => ({ ...blankPage, nextPageToken: `page-${index + 1}`, hasMore: true }));
    vi.mocked(bootstrap).mockImplementation(async (pageToken) => { void pageToken; return tokenPages.shift() ?? { ...blankPage, cursor: '5' }; });
    const first = await syncNow(owner);
    expect(first.moreWork).toBe(true);
    expect(await getCursor(owner)).toBe('0');
    const second = await syncNow(owner);
    expect(second.moreWork).toBe(false);
    expect(await getCursor(owner)).toBe('5');
  });
});
