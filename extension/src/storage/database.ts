import type { CreateMemoryRequest, Memory, SyncMutation, SyncMutationResult, SyncTombstone } from '@memdev/contracts';

const databaseVersion = 2;
export type QueueState = 'queued' | 'conflict' | 'invalid' | 'blocked';
export type LocalRecord = {
  id: string; ownerId: string; payload: CreateMemoryRequest; remote: Memory | null;
  tombstone: SyncTombstone | null; pendingDelete?: boolean; localUpdatedAt: string; syncState: 'queued' | 'synced' | 'conflict' | 'invalid' | 'blocked';
  error?: string;
};
export type PendingMutation = {
  mutation: SyncMutation; ownerId: string; state: QueueState; createdAt: number;
  attempts: number; nextAttemptAt: number; error?: string;
};
export type BootstrapState = { cursor: string; pageToken: string | null };
type MetaRecord = { key: string; value: string | BootstrapState };

function openDatabase(ownerId: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(`memdev-${ownerId}`, databaseVersion);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (!db.objectStoreNames.contains('memories')) db.createObjectStore('memories', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('mutations')) db.createObjectStore('mutations', { keyPath: 'mutation.mutationId' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      if (event.oldVersion < 2 && !db.objectStoreNames.contains('tombstones')) {
        db.createObjectStore('tombstones', { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local memory storage.'));
    request.onblocked = () => reject(new Error('Close another MemDev extension window to upgrade local storage.'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error('Local storage transaction failed.'));
  });
}

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Local storage request failed.'));
  });
}

async function withStores<T>(ownerId: string, stores: string[], mode: IDBTransactionMode,
  action: (transaction: IDBTransaction) => Promise<T>): Promise<T> {
  const db = await openDatabase(ownerId);
  try {
    const transaction = db.transaction(stores, mode);
    const done = transactionDone(transaction);
    const result = await action(transaction);
    await done;
    return result;
  } finally { db.close(); }
}

export async function listLocalRecords(ownerId: string): Promise<LocalRecord[]> {
  return withStores(ownerId, ['memories'], 'readonly', async (tx) =>
    (await requestValue(tx.objectStore('memories').getAll()) as LocalRecord[])
      .filter((record) => !record.tombstone && !record.pendingDelete).sort((a, b) => b.localUpdatedAt.localeCompare(a.localUpdatedAt)));
}

export async function listAllLocalRecords(ownerId: string): Promise<LocalRecord[]> {
  return withStores(ownerId, ['memories'], 'readonly', async (tx) =>
    requestValue(tx.objectStore('memories').getAll()) as Promise<LocalRecord[]>);
}

export function localRecordToMemory(record: LocalRecord): Memory {
  const payload = record.payload;
  const createdAt = record.remote?.createdAt ?? payload.clientCreatedAt ?? record.localUpdatedAt;
  return {
    id: record.id, captureType: payload.captureType,
    title: payload.title ?? record.remote?.title ?? null,
    selectedText: payload.captureType === 'text' ? payload.selectedText : payload.selectedText ?? null,
    manualNote: payload.manualNote ?? null,
    sourceUrl: payload.sourceUrl ?? null, pageTitle: payload.pageTitle ?? null, domain: payload.domain ?? null,
    tags: payload.tags ?? [], topic: payload.topic ?? null, language: payload.language ?? null,
    isCode: payload.isCode ?? false, codeLanguage: payload.codeLanguage ?? null,
    clientCreatedAt: payload.clientCreatedAt ?? null, createdAt,
    updatedAt: record.remote?.updatedAt ?? record.localUpdatedAt,
    lastRevisitedAt: record.remote?.lastRevisitedAt ?? null, revisitCount: record.remote?.revisitCount ?? 0,
    version: record.remote?.version ?? 1,
  };
}

export async function listQueue(ownerId: string): Promise<PendingMutation[]> {
  return withStores(ownerId, ['mutations'], 'readonly', async (tx) =>
    (await requestValue(tx.objectStore('mutations').getAll()) as PendingMutation[])
      .sort((a, b) => a.createdAt - b.createdAt));
}

export async function saveCapture(ownerId: string, payload: CreateMemoryRequest): Promise<string> {
  const id = crypto.randomUUID();
  const mutationId = crypto.randomUUID();
  const now = new Date().toISOString();
  const record: LocalRecord = { id, ownerId, payload, remote: null, tombstone: null, localUpdatedAt: now, syncState: 'queued' };
  const mutation: PendingMutation = { ownerId, state: 'queued', createdAt: Date.now(), attempts: 0, nextAttemptAt: 0,
    mutation: { mutationId, operation: 'create', memoryId: id, memory: payload } };
  await withStores(ownerId, ['memories', 'mutations'], 'readwrite', async (tx) => {
    tx.objectStore('memories').put(record);
    tx.objectStore('mutations').put(mutation);
  });
  return id;
}

export async function queueDelete(ownerId: string, id: string): Promise<void> {
  await withStores(ownerId, ['memories', 'mutations'], 'readwrite', async (tx) => {
    const memories = tx.objectStore('memories');
    const mutations = tx.objectStore('mutations');
    const record = await requestValue(memories.get(id)) as LocalRecord | undefined;
    if (!record || record.tombstone) return;
    const queue = await requestValue(mutations.getAll()) as PendingMutation[];
    const create = queue.find((entry) => entry.mutation.memoryId === id && entry.mutation.operation === 'create');
    if (create && create.attempts === 0) {
      mutations.delete(create.mutation.mutationId);
      memories.delete(id);
      return;
    }
    if (queue.some((entry) => entry.mutation.memoryId === id && entry.mutation.operation === 'delete')) return;
    const mutationId = crypto.randomUUID();
    mutations.put({ ownerId, state: 'queued', createdAt: Date.now(), attempts: 0, nextAttemptAt: 0,
      mutation: { mutationId, operation: 'delete', memoryId: id, baseVersion: record.remote?.version ?? 1 } } satisfies PendingMutation);
    record.syncState = 'queued';
    record.pendingDelete = true;
    record.localUpdatedAt = new Date().toISOString();
    memories.put(record);
  });
}

export async function getBootstrapState(ownerId: string): Promise<BootstrapState | null> {
  return withStores(ownerId, ['meta'], 'readonly', async (tx) => {
    const record = await requestValue(tx.objectStore('meta').get('bootstrap')) as MetaRecord | undefined;
    return record?.value as BootstrapState | undefined ?? null;
  });
}

export async function getCursor(ownerId: string): Promise<string> {
  return withStores(ownerId, ['meta'], 'readonly', async (tx) => {
    const record = await requestValue(tx.objectStore('meta').get('cursor')) as MetaRecord | undefined;
    return typeof record?.value === 'string' ? record.value : '0';
  });
}

export async function hasCompletedBootstrap(ownerId: string): Promise<boolean> {
  return withStores(ownerId, ['meta'], 'readonly', async (tx) => {
    const record = await requestValue(tx.objectStore('meta').get('bootstrapComplete')) as MetaRecord | undefined;
    return record?.value === 'yes';
  });
}

export async function applyBootstrapPage(ownerId: string, page: {
  memories: Memory[]; tombstones: SyncTombstone[]; cursor: string; nextPageToken: string | null;
}): Promise<void> {
  await withStores(ownerId, ['memories', 'meta', 'tombstones'], 'readwrite', async (tx) => {
    const memories = tx.objectStore('memories');
    const tombstones = tx.objectStore('tombstones');
    for (const memory of page.memories) await mergeRemoteMemory(memories, ownerId, memory);
    for (const tombstone of page.tombstones) await mergeRemoteTombstone(memories, tombstones, ownerId, tombstone);
    const meta = tx.objectStore('meta');
    if (page.nextPageToken) meta.put({ key: 'bootstrap', value: { cursor: page.cursor, pageToken: page.nextPageToken } } satisfies MetaRecord);
    else {
      meta.put({ key: 'cursor', value: page.cursor } satisfies MetaRecord);
      meta.put({ key: 'bootstrapComplete', value: 'yes' } satisfies MetaRecord);
      meta.delete('bootstrap');
    }
  });
}

export type SyncChange = { memory: Memory | SyncTombstone | { id: string; version: number; deletedAt: null }; memoryId: string };
export async function applyChanges(ownerId: string, changes: SyncChange[], nextCursor: string): Promise<void> {
  await withStores(ownerId, ['memories', 'meta', 'tombstones'], 'readwrite', async (tx) => {
    const memories = tx.objectStore('memories');
    const tombstones = tx.objectStore('tombstones');
    for (const change of changes) {
      if ('deletedAt' in change.memory) {
        await mergeRemoteTombstone(memories, tombstones, ownerId, { ...change.memory, deletedAt: change.memory.deletedAt ?? new Date().toISOString() });
      } else await mergeRemoteMemory(memories, ownerId, change.memory);
    }
    tx.objectStore('meta').put({ key: 'cursor', value: nextCursor } satisfies MetaRecord);
  });
}

export async function beginSync(ownerId: string, now: number): Promise<PendingMutation[]> {
  const queue = await listQueue(ownerId);
  const seen = new Set<string>();
  return queue.filter((entry) => {
    if (seen.has(entry.mutation.memoryId)) return false;
    seen.add(entry.mutation.memoryId);
    return entry.state === 'queued' && entry.nextAttemptAt <= now;
  }).slice(0, 25);
}

export async function markMutationBlocked(ownerId: string, mutationId: string, reason = 'Blocked by the sensitive-site policy.'):
Promise<void> {
  await withStores(ownerId, ['memories', 'mutations'], 'readwrite', async (tx) => {
    const mutations = tx.objectStore('mutations');
    const queue = await requestValue(mutations.get(mutationId)) as PendingMutation | undefined;
    if (!queue) return;
    queue.state = 'blocked';
    queue.error = `${reason} Remove this item or update the policy before syncing.`;
    mutations.put(queue);
    const memories = tx.objectStore('memories');
    const record = await requestValue(memories.get(queue.mutation.memoryId)) as LocalRecord | undefined;
    if (record) { record.syncState = 'blocked'; record.error = queue.error; memories.put(record); }
  });
}

export async function requeueMutation(ownerId: string, mutationId: string): Promise<void> {
  await withStores(ownerId, ['memories', 'mutations'], 'readwrite', async (tx) => {
    const mutations = tx.objectStore('mutations');
    const queue = await requestValue(mutations.get(mutationId)) as PendingMutation | undefined;
    if (!queue) return;
    queue.state = 'queued'; queue.error = undefined; queue.nextAttemptAt = 0;
    mutations.put(queue);
    const memories = tx.objectStore('memories');
    const record = await requestValue(memories.get(queue.mutation.memoryId)) as LocalRecord | undefined;
    if (record) { record.syncState = 'queued'; record.error = undefined; memories.put(record); }
  });
}

export async function discardBlockedMutation(ownerId: string, mutationId: string): Promise<void> {
  await withStores(ownerId, ['memories', 'mutations'], 'readwrite', async (tx) => {
    const mutations = tx.objectStore('mutations');
    const selected = await requestValue(mutations.get(mutationId)) as PendingMutation | undefined;
    if (!selected || selected.state !== 'blocked') throw new Error('This queued item is no longer blocked.');
    const memories = tx.objectStore('memories');
    const record = await requestValue(memories.get(selected.mutation.memoryId)) as LocalRecord | undefined;
    const queue = await requestValue(mutations.getAll()) as PendingMutation[];
    for (const item of queue) if (item.mutation.memoryId === selected.mutation.memoryId) mutations.delete(item.mutation.mutationId);
    if (!record) return;
    if (!record.remote && !record.tombstone) { memories.delete(record.id); return; }
    if (record.remote) record.payload = remoteToPayload(record.remote);
    record.pendingDelete = false;
    record.syncState = 'synced';
    record.error = undefined;
    memories.put(record);
  });
}

export async function resolveMutation(ownerId: string, mutationId: string, resolution: 'use_server' | 'retry_local'): Promise<void> {
  await withStores(ownerId, ['memories', 'mutations'], 'readwrite', async (tx) => {
    const mutations = tx.objectStore('mutations');
    const queue = await requestValue(mutations.get(mutationId)) as PendingMutation | undefined;
    if (!queue) return;
    const memories = tx.objectStore('memories');
    const record = await requestValue(memories.get(queue.mutation.memoryId)) as LocalRecord | undefined;
    if (resolution === 'use_server') {
      mutations.delete(mutationId);
      if (record) {
        if (record.remote) record.payload = remoteToPayload(record.remote);
        else { memories.delete(record.id); return; }
        record.pendingDelete = false;
        record.syncState = 'synced'; record.error = undefined; memories.put(record);
      }
      return;
    }
    const nextId = crypto.randomUUID();
    if (queue.mutation.operation === 'create') {
      if (!record) throw new Error('The local capture is unavailable.');
      const nextMemoryId = crypto.randomUUID();
      const payload = queue.mutation.memory;
      mutations.delete(mutationId);
      record.id = nextMemoryId; record.remote = null; record.tombstone = null; record.syncState = 'queued';
      memories.delete(queue.mutation.memoryId); memories.put(record);
      queue.mutation = { mutationId: nextId, operation: 'create', memoryId: nextMemoryId, memory: payload };
    } else {
      if (!record?.remote || record.tombstone) throw new Error('The server copy is deleted or unavailable; choose the server state.');
      const baseVersion = record.remote.version;
      queue.mutation = queue.mutation.operation === 'update'
        ? { ...queue.mutation, mutationId: nextId, baseVersion }
        : { ...queue.mutation, mutationId: nextId, baseVersion };
      mutations.delete(mutationId);
      record.pendingDelete = false; record.syncState = 'queued'; record.error = undefined; memories.put(record);
    }
    queue.state = 'queued'; queue.attempts = 0; queue.nextAttemptAt = 0; queue.error = undefined; queue.createdAt = Date.now();
    mutations.put(queue);
  });
}

export async function applyMutationResult(ownerId: string, result: SyncMutationResult): Promise<void> {
  await withStores(ownerId, ['memories', 'mutations', 'tombstones'], 'readwrite', async (tx) => {
    const mutations = tx.objectStore('mutations');
    const queue = await requestValue(mutations.get(result.mutationId)) as PendingMutation | undefined;
    if (!queue) return;
    const memories = tx.objectStore('memories');
    const record = await requestValue(memories.get(queue.mutation.memoryId)) as LocalRecord | undefined;
    if (result.status === 'applied') {
      mutations.delete(result.mutationId);
      if (record) {
        if (result.memory && 'deletedAt' in result.memory) {
          record.tombstone = result.memory;
          tx.objectStore('tombstones').put(result.memory);
        }
        else if (result.memory) record.remote = result.memory;
        const remaining = await requestValue(mutations.getAll()) as PendingMutation[];
        record.syncState = remaining.some((entry) => entry.mutation.memoryId === record.id && entry.state === 'queued') ? 'queued' : 'synced';
        record.error = undefined;
        memories.put(record);
      }
      return;
    }
    queue.state = result.status === 'invalid' ? 'invalid' : 'conflict';
    queue.error = result.code ?? result.status;
    mutations.put(queue);
    if (record) {
      record.pendingDelete = false;
      if (result.memory && 'deletedAt' in result.memory) {
        record.tombstone = result.memory;
        tx.objectStore('tombstones').put(result.memory);
      }
      else if (result.memory) record.remote = result.memory;
      record.syncState = queue.state;
      record.error = queue.error;
      memories.put(record);
    }
  });
}

export async function scheduleRetry(ownerId: string, mutationId: string, message: string): Promise<void> {
  await withStores(ownerId, ['mutations'], 'readwrite', async (tx) => {
    const store = tx.objectStore('mutations');
    const queue = await requestValue(store.get(mutationId)) as PendingMutation | undefined;
    if (!queue) return;
    queue.attempts += 1;
    queue.nextAttemptAt = Date.now() + Math.min(60 * 60_000, 1000 * 2 ** Math.min(queue.attempts, 12));
    queue.error = message;
    store.put(queue);
  });
}

async function mergeRemoteMemory(store: IDBObjectStore, ownerId: string, remote: Memory): Promise<void> {
  const current = await requestValue(store.get(remote.id)) as LocalRecord | undefined;
  if (current?.remote && current.remote.version >= remote.version) return;
  const payload = remoteToPayload(remote);
  store.put({ id: remote.id, ownerId, payload: current?.syncState === 'queued' ? current.payload : payload,
    remote, tombstone: null, localUpdatedAt: current?.localUpdatedAt ?? remote.updatedAt,
    syncState: current?.syncState === 'queued' ? 'queued' : 'synced' } satisfies LocalRecord);
}

function remoteToPayload(remote: Memory): CreateMemoryRequest {
  return remote.captureType === 'text'
    ? { captureType: 'text', selectedText: remote.selectedText ?? '', title: remote.title, manualNote: remote.manualNote,
      sourceUrl: remote.sourceUrl, pageTitle: remote.pageTitle, domain: remote.domain, tags: remote.tags, topic: remote.topic,
      language: remote.language, isCode: remote.isCode, codeLanguage: remote.codeLanguage, clientCreatedAt: remote.clientCreatedAt ?? undefined }
    : { captureType: 'url', sourceUrl: remote.sourceUrl ?? '', selectedText: remote.selectedText, title: remote.title,
      manualNote: remote.manualNote, pageTitle: remote.pageTitle, domain: remote.domain, tags: remote.tags, topic: remote.topic,
      language: remote.language, isCode: remote.isCode, codeLanguage: remote.codeLanguage, clientCreatedAt: remote.clientCreatedAt ?? undefined };
}

async function mergeRemoteTombstone(store: IDBObjectStore, tombstones: IDBObjectStore, ownerId: string, tombstone: SyncTombstone): Promise<void> {
  const current = await requestValue(store.get(tombstone.id)) as LocalRecord | undefined;
  const existing = await requestValue(tombstones.get(tombstone.id)) as SyncTombstone | undefined;
  if ((current?.remote?.version ?? 0) > tombstone.version || (existing?.version ?? 0) > tombstone.version) return;
  if (!existing || existing.version <= tombstone.version) tombstones.put(tombstone);
  if (current) store.put({ ...current, ownerId, tombstone, syncState: 'synced', error: undefined } satisfies LocalRecord);
}
