import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { applyBootstrapPage, applyChanges, discardBlockedMutation, getCursor, listLocalRecords, listQueue, markMutationBlocked, saveCapture } from './database';
import type { Memory } from '@memdev/contracts';

function memory(id: string, version = 1): Memory {
  return { id, captureType: 'text', title: null, selectedText: 'server note', manualNote: null, sourceUrl: 'https://example.com/',
    pageTitle: 'Example', domain: 'example.com', tags: [], topic: null, language: null, isCode: false, codeLanguage: null,
    clientCreatedAt: null, createdAt: '2026-11-27T10:00:00Z', updatedAt: '2026-11-27T10:00:00Z',
    lastRevisitedAt: null, revisitCount: 0, version };
}

describe('IndexedDB account storage', () => {
  it('upgrades the v1 schema with a tombstone store without losing the existing stores', async () => {
    const owner = crypto.randomUUID();
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(`memdev-${owner}`, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('memories', { keyPath: 'id' });
        request.result.createObjectStore('mutations', { keyPath: 'mutation.mutationId' });
        request.result.createObjectStore('meta', { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    old.close();
    await applyBootstrapPage(owner, { memories: [], tombstones: [{ id: crypto.randomUUID(), version: 2, deletedAt: '2026-11-27T11:00:00Z' }], cursor: '5', nextPageToken: null });
    const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(`memdev-${owner}`);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    expect(upgraded.version).toBe(2);
    expect([...upgraded.objectStoreNames]).toEqual(expect.arrayContaining(['memories', 'mutations', 'meta', 'tombstones']));
    upgraded.close();
  });

  it('persists local captures and stable queued mutation IDs independently by account', async () => {
    const ownerA = crypto.randomUUID(); const ownerB = crypto.randomUUID();
    const id = await saveCapture(ownerA, { captureType: 'text', selectedText: 'local note', sourceUrl: 'https://example.com/' });
    const queue = await listQueue(ownerA);
    expect(queue).toHaveLength(1);
    expect(queue[0]?.mutation).toMatchObject({ operation: 'create', memoryId: id });
    expect((await listLocalRecords(ownerA)).map((record) => record.payload.selectedText)).toEqual(['local note']);
    expect(await listLocalRecords(ownerB)).toEqual([]);
  });

  it('lets the user remove a blocked local capture without sending it', async () => {
    const owner = crypto.randomUUID();
    await saveCapture(owner, { captureType: 'url', sourceUrl: 'https://secure.chase.com/' });
    const queued = (await listQueue(owner))[0]!;
    await markMutationBlocked(owner, queued.mutation.mutationId);
    await discardBlockedMutation(owner, queued.mutation.mutationId);
    expect(await listQueue(owner)).toEqual([]);
    expect(await listLocalRecords(owner)).toEqual([]);
  });

  it('applies snapshot pages without overwriting pending local captures and commits the boundary only on the last page', async () => {
    const owner = crypto.randomUUID(); const localId = await saveCapture(owner, { captureType: 'text', selectedText: 'keep my pending text' });
    await applyBootstrapPage(owner, { memories: [memory(localId)], tombstones: [], cursor: '41', nextPageToken: 'page-2' });
    expect(await getCursor(owner)).toBe('0');
    expect((await listLocalRecords(owner))[0]?.payload.selectedText).toBe('keep my pending text');
    await applyBootstrapPage(owner, { memories: [], tombstones: [], cursor: '41', nextPageToken: null });
    expect(await getCursor(owner)).toBe('41');
    expect(await listQueue(owner)).toHaveLength(1);
  });

  it('applies pull tombstones idempotently and advances the cursor atomically', async () => {
    const owner = crypto.randomUUID(); const recordId = await saveCapture(owner, { captureType: 'text', selectedText: 'will be deleted' });
    const initial = memory(recordId);
    await applyBootstrapPage(owner, { memories: [initial], tombstones: [], cursor: '7', nextPageToken: null });
    await applyChanges(owner, [{ memoryId: recordId, memory: { id: recordId, version: 2, deletedAt: '2026-11-27T11:00:00Z' } }], '9');
    expect(await getCursor(owner)).toBe('9');
    expect(await listLocalRecords(owner)).toEqual([]);
    await applyChanges(owner, [{ memoryId: recordId, memory: { id: recordId, version: 2, deletedAt: '2026-11-27T11:00:00Z' } }], '9');
    expect(await getCursor(owner)).toBe('9');
  });
});
