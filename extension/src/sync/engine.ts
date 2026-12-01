import { checkCaptureUrl } from '../lib/blocked-sites';
import {
  applyBootstrapPage, applyChanges, applyMutationResult, beginSync, getBootstrapState, getCursor,
  hasCompletedBootstrap, listAllLocalRecords, listQueue, markMutationBlocked, PendingMutation, requeueMutation, scheduleRetry,
} from '../storage/database';
import { bootstrap, currentUser, getPrivacySettings, pullChanges, pushMutations, ExtensionApiError } from '../services/api';

export type SyncSummary = { bootstrapped: number; pulled: number; pushed: number; moreWork: boolean };
let activeSync: Promise<SyncSummary> | null = null;

export function syncNow(ownerId: string): Promise<SyncSummary> {
  if (activeSync) return activeSync;
  activeSync = runSync(ownerId).finally(() => { activeSync = null; });
  return activeSync;
}

async function runSync(ownerId: string): Promise<SyncSummary> {
  const summary: SyncSummary = { bootstrapped: 0, pulled: 0, pushed: 0, moreWork: false };
  await requireOwner(ownerId);
  let bootstrapState = await getBootstrapState(ownerId);
  if (bootstrapState || !await hasCompletedBootstrap(ownerId)) {
    for (let pageIndex = 0; pageIndex < 20; pageIndex += 1) {
      await requireOwner(ownerId);
      const page = await bootstrap(bootstrapState?.pageToken ?? undefined);
      if (bootstrapState && page.cursor !== bootstrapState.cursor) throw new ExtensionApiError(502, 'The bootstrap boundary changed between pages.');
      await applyBootstrapPage(ownerId, page);
      summary.bootstrapped += page.memories.length + page.tombstones.length;
      if (!page.nextPageToken) { bootstrapState = null; break; }
      bootstrapState = { cursor: page.cursor, pageToken: page.nextPageToken };
      summary.moreWork = pageIndex === 19;
    }
  }
  if (bootstrapState) return { ...summary, moreWork: true };

  for (let pageIndex = 0; pageIndex < 20; pageIndex += 1) {
    await requireOwner(ownerId);
    const cursor = await getCursor(ownerId);
    const page = await pullChanges(cursor);
    await applyChanges(ownerId, page.changes, page.nextCursor);
    summary.pulled += page.changes.length;
    if (!page.hasMore) break;
    summary.moreWork = pageIndex === 19;
  }

  for (let batchIndex = 0; batchIndex < 10; batchIndex += 1) {
    const allRecords = await listAllLocalRecords(ownerId);
    const recordsById = new Map(allRecords.map((record) => [record.id, record]));
    const privacySettings = await getPrivacySettings(ownerId);
    for (const entry of await listQueue(ownerId)) {
      if (entry.state !== 'blocked') continue;
      const record = recordsById.get(entry.mutation.memoryId);
      const sourceUrl = entry.mutation.operation === 'create' ? entry.mutation.memory.sourceUrl : record?.payload.sourceUrl;
      const knownUrl = sourceUrl ?? (record?.remote?.domain ? `https://${record.remote.domain}` : null);
      if (knownUrl && checkCaptureUrl(knownUrl, privacySettings).allowed) await requeueMutation(ownerId, entry.mutation.mutationId);
    }
    const eligible = await beginSync(ownerId, Date.now());
    if (eligible.length === 0) break;
    const sendable: PendingMutation[] = [];
    for (const entry of eligible) {
      const record = recordsById.get(entry.mutation.memoryId);
      const sourceUrl = entry.mutation.operation === 'create' ? entry.mutation.memory.sourceUrl : record?.payload.sourceUrl;
      const knownUrl = sourceUrl ?? (record?.remote?.domain ? `https://${record.remote.domain}` : null);
      if (!knownUrl) await markMutationBlocked(ownerId, entry.mutation.mutationId, 'The original page URL is unavailable, so the sensitive-site policy cannot be checked.');
      else if (!checkCaptureUrl(knownUrl, privacySettings).allowed) await markMutationBlocked(ownerId, entry.mutation.mutationId);
      else sendable.push(entry);
    }
    if (sendable.length === 0) continue;
    try {
      await requireOwner(ownerId);
      const result = await pushMutations(sendable.map((entry) => entry.mutation));
      const returned = new Set<string>();
      for (const item of result.results) {
        returned.add(item.mutationId);
        await applyMutationResult(ownerId, item);
      }
      for (const entry of sendable) {
        if (!returned.has(entry.mutation.mutationId)) {
          await scheduleRetry(ownerId, entry.mutation.mutationId, 'The API omitted this mutation result.');
        } else summary.pushed += 1;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Synchronization failed.';
      if (error instanceof ExtensionApiError && error.status === 401) { summary.moreWork = true; break; }
      const transient = !(error instanceof ExtensionApiError) || error.status === 0 || error.status === 429 || error.status >= 500;
      for (const entry of sendable) {
        if (transient) await scheduleRetry(ownerId, entry.mutation.mutationId, message);
        else await applyMutationResult(ownerId, { mutationId: entry.mutation.mutationId, status: 'invalid', code: message });
      }
      if (transient) { summary.moreWork = true; break; }
    }
    if (batchIndex === 9 && (await beginSync(ownerId, Date.now())).length > 0) summary.moreWork = true;
  }
  const remaining = await listQueue(ownerId);
  if (remaining.some((entry) => entry.state === 'queued' && entry.nextAttemptAt > Date.now())) summary.moreWork = true;
  return summary;
}

async function requireOwner(ownerId: string): Promise<void> {
  const user = await currentUser();
  if (user.id !== ownerId) throw new ExtensionApiError(401, 'The signed-in account changed. Sign in again to continue.');
}
