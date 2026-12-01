import { createMemoryRequestSchema, type CreateMemoryRequest } from '@memdev/contracts';
import { checkCaptureUrl } from './lib/blocked-sites';
import { currentUser, getApiBaseUrl, getBlockedDomains, hasApiPermission, signIn, signOut, validateCapture } from './services/api';
import { openDashboard } from './services/dashboard';
import { discardBlockedMutation, listAllLocalRecords, listLocalRecords, listQueue, localRecordToMemory, queueDelete, resolveMutation, saveCapture } from './storage/database';
import { syncNow } from './sync/engine';

type Message = { type: string; [key: string]: unknown };
type Reply = { ok: true; data: unknown } | { ok: false; error: string; status?: number };
const pendingCaptureKey = 'pendingContextCapture';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => chrome.contextMenus.create({ id: 'memdev-save-selection', title: 'Review selection in MemDev', contexts: ['selection'] }));
  chrome.alarms.create('memdev-sync-retry', { periodInMinutes: 1 });
});
chrome.runtime.onStartup.addListener(() => chrome.alarms.create('memdev-sync-retry', { periodInMinutes: 1 }));
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'memdev-sync-retry') void resumePendingSync();
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'memdev-save-selection' || !info.selectionText?.trim() || !tab?.url) return;
  void openContextCapture(info.selectionText, tab.url, tab.title ?? '', tab.id).catch(() => undefined);
});

chrome.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
  if (typeof raw !== 'object' || raw === null || !('type' in raw) || typeof raw.type !== 'string') return;
  void handle(raw as Message).then((data) => sendResponse({ ok: true, data } satisfies Reply), (error: unknown) => {
    const status = typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number' ? error.status : undefined;
    sendResponse({ ok: false, error: error instanceof Error ? error.message : 'MemDev could not complete that action.', status } satisfies Reply);
  });
  return true;
});

async function handle(message: Message): Promise<unknown> {
  if (message.type === 'GET_STATE') return state();
  if (message.type === 'GET_PENDING_CAPTURE') return pendingCapture();
  if (message.type === 'SIGN_IN' || message.type === 'REGISTER') {
    const user = await signIn(String(message.email ?? ''), String(message.password ?? ''), message.type === 'REGISTER', String(message.displayName ?? ''));
    return { user };
  }
  if (message.type === 'SIGN_OUT') { await signOut(); return { signedOut: true }; }
  if (message.type === 'OPEN_DASHBOARD') return openDashboard();
  if (message.type === 'READ_PAGE') return readPage(false);
  if (message.type === 'READ_SELECTION') return readPage(true);
  if (message.type === 'CLEAR_SELECTION') {
    const tabId = message.tabId;
    if (typeof tabId === 'number' && Number.isInteger(tabId)) {
      await chrome.tabs.sendMessage(tabId, { type: 'MEMDEV_CLEAR_SELECTION' });
    }
    return { cleared: true };
  }
  if (message.type === 'SAVE_CAPTURE') {
    const user = await currentUser();
    const payload = validateCapture(message.payload);
    if (!payload.sourceUrl) throw new Error('The page URL is required so MemDev can apply your sensitive-site policy.');
    const blockedDomains = await getBlockedDomains();
    const checked = payload.sourceUrl ? checkCaptureUrl(payload.sourceUrl, blockedDomains) : null;
    if (checked && !checked.allowed) throw new Error('This site is blocked. The capture was not stored or queued.');
    const id = await saveCapture(user.id, payload);
    void syncNow(user.id).catch(() => undefined);
    return { id, queued: true };
  }
  if (message.type === 'DELETE_MEMORY') {
    const user = await currentUser();
    const id = String(message.id ?? '');
    const record = (await listAllLocalRecords(user.id)).find((item) => item.id === id);
    if (!record) throw new Error('This saved item is unavailable.');
    const sourceUrl = record.payload.sourceUrl ?? (record.remote?.domain ? `https://${record.remote.domain}` : null);
    if (!sourceUrl || !checkCaptureUrl(sourceUrl, await getBlockedDomains()).allowed) {
      throw new Error('This site is blocked. The delete was not added to the sync queue.');
    }
    await queueDelete(user.id, id);
    void syncNow(user.id).catch(() => undefined);
    return { queued: true };
  }
  if (message.type === 'SYNC_NOW') {
    const user = await currentUser();
    return syncNow(user.id);
  }
  if (message.type === 'RESOLVE_MUTATION') {
    const user = await currentUser();
    const resolution = message.resolution === 'retry_local' ? 'retry_local' : 'use_server';
    await resolveMutation(user.id, String(message.mutationId ?? ''), resolution);
    if (resolution === 'retry_local') void syncNow(user.id).catch(() => undefined);
    return { resolved: true };
  }
  if (message.type === 'DISCARD_BLOCKED') {
    const user = await currentUser();
    await discardBlockedMutation(user.id, String(message.mutationId ?? ''));
    return { discarded: true };
  }
  throw new Error('Unknown extension action.');
}

async function state() {
  const [blockedDomains, apiBaseUrl, permitted] = await Promise.all([getBlockedDomains(), getApiBaseUrl(), hasApiPermission()]);
  if (!permitted) return { user: null, memories: [], queue: [], blockedDomains, apiBaseUrl };
  try {
    const user = await currentUser();
    const [records, queue] = await Promise.all([listLocalRecords(user.id), listQueue(user.id)]);
    return { user, memories: records.map((record) => ({ ...localRecordToMemory(record), localState: record.syncState })), queue, blockedDomains, apiBaseUrl };
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'status' in error && error.status === 401) {
      return { user: null, memories: [], queue: [], blockedDomains, apiBaseUrl };
    }
    throw error;
  }
}

async function pendingCapture(): Promise<unknown> {
  const result = await chrome.storage.session.get(pendingCaptureKey);
  await chrome.storage.session.remove(pendingCaptureKey);
  return result[pendingCaptureKey] ?? null;
}

async function readPage(selection: boolean): Promise<{ url: string; title: string; selectedText: string; capturedAt: string; sourceTabId: number }> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) throw new Error('Open a regular webpage to capture it.');
  const checked = checkCaptureUrl(tab.url, await getBlockedDomains());
  if (!checked.allowed) throw new Error(checked.reason === 'blocked_domain' ? 'This site is blocked by your sensitive-site policy.' : 'This browser page cannot be captured.');
  let selectedText = '';
  let title = tab.title ?? '';
  if (selection) {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    const context = await chrome.tabs.sendMessage(tab.id, { type: 'MEMDEV_READ_SELECTION' }) as { url?: string; selectedText?: string; title?: string } | undefined;
    selectedText = context?.selectedText ?? '';
    title = context?.title ?? title;
    if (context?.url && context.url !== checked.url.href) throw new Error('The page changed while capture was starting. Please try again.');
    if (!selectedText.trim()) throw new Error('Select text on the page before capturing it.');
  }
  const context = { url: checked.url.href, title, selectedText, capturedAt: new Date().toISOString(), sourceTabId: tab.id };
  if (selection) {
    const parsed = createMemoryRequestSchema.safeParse({ captureType: 'text', selectedText, sourceUrl: context.url,
      pageTitle: context.title, domain: checked.url.hostname, clientCreatedAt: context.capturedAt });
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'The selection is not valid.');
  }
  return context;
}

async function openContextCapture(selectedText: string, pageUrl: string, title: string, sourceTabId?: number): Promise<void> {
  const checked = checkCaptureUrl(pageUrl, await getBlockedDomains());
  if (!checked.allowed) return;
  let readableText = selectedText;
  if (sourceTabId !== undefined) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: sourceTabId }, files: ['content.js'] });
      const selection = await chrome.tabs.sendMessage(sourceTabId, { type: 'MEMDEV_READ_SELECTION' }) as { selectedText?: string } | undefined;
      readableText = selection?.selectedText ?? '';
    } catch { /* Keep the browser-provided plain-text selection if injection is unavailable. */ }
  }
  const context = { url: checked.url.href, title, selectedText: readableText, capturedAt: new Date().toISOString(),
    ...(sourceTabId === undefined ? {} : { sourceTabId }) };
  const payload: CreateMemoryRequest = validateCapture({ captureType: 'text', selectedText: readableText, sourceUrl: context.url,
    pageTitle: title, domain: checked.url.hostname, clientCreatedAt: context.capturedAt });
  await chrome.storage.session.set({ [pendingCaptureKey]: { context, payload } });
  await chrome.tabs.create({ url: chrome.runtime.getURL('popup.html?context=1') });
}

async function resumePendingSync(): Promise<void> {
  try {
    const user = await currentUser();
    void syncNow(user.id).catch(() => undefined);
  } catch { /* A signed-out extension has nothing to synchronize. */ }
}
