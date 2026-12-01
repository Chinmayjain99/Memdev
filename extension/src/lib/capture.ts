import { createMemoryRequestSchema, type CreateMemoryRequest, type PrivacySettings } from '@memdev/contracts';
import { checkCaptureUrl } from './blocked-sites';

export type PageContext = { url: string; title: string; selectedText: string; capturedAt: string; sourceTabId?: number };
export type CaptureDraft = CreateMemoryRequest;

export function makeCaptureDraft(context: PageContext, input: {
  captureType: 'text' | 'url'; title?: string; manualNote?: string; tags?: string[];
}, privacySettings?: PrivacySettings): CaptureDraft {
  const checked = checkCaptureUrl(context.url, privacySettings);
  if (!checked.allowed) throw new Error(checked.reason === 'blocked_domain' ? 'This site is blocked by your sensitive-site policy.' : 'This page URL is not supported.');
  const metadata = {
    ...(input.title?.trim() ? { title: input.title.trim() } : {}),
    ...(input.manualNote?.trim() ? { manualNote: input.manualNote.trim() } : {}),
    ...(input.tags?.length ? { tags: input.tags } : {}),
    sourceUrl: checked.url.href,
    pageTitle: context.title.slice(0, 1000),
    domain: checked.url.hostname,
    clientCreatedAt: context.capturedAt,
  };
  const raw = input.captureType === 'text'
    ? { ...metadata, captureType: 'text' as const, selectedText: context.selectedText }
    : { ...metadata, captureType: 'url' as const };
  const result = createMemoryRequestSchema.safeParse(raw);
  if (!result.success) throw new Error(result.error.issues[0]?.message ?? 'Capture details are invalid.');
  return result.data;
}

export function parseTags(value: string): string[] {
  return [...new Set(value.split(',').map((tag) => tag.trim()).filter(Boolean))];
}

export async function saveCaptureAndClearSelection(
  captureType: 'text' | 'url',
  sourceTabId: number | undefined,
  save: () => Promise<void>,
  clearSelection: (tabId: number) => Promise<void>,
): Promise<void> {
  await save();
  if (captureType === 'text' && sourceTabId !== undefined) {
    try { await clearSelection(sourceTabId); } catch { /* Saving is already complete. */ }
  }
}
