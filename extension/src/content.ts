import { extractReadableSelection, hasSensitiveFormContext } from './lib/selection';

const contentWindow = window as Window & { __memdevCaptureInstalled?: boolean };
if (!contentWindow.__memdevCaptureInstalled) {
  contentWindow.__memdevCaptureInstalled = true;
  chrome.runtime.onMessage.addListener((message: unknown, _sender: unknown, sendResponse: (response: unknown) => void) => {
    if (typeof message !== 'object' || message === null || !('type' in message)) return;
    if (message.type === 'MEMDEV_CHECK_PAGE') {
      sendResponse({ url: location.href, title: document.title, sensitiveFormDetected: hasSensitiveFormContext(document) });
    }
    if (message.type === 'MEMDEV_READ_SELECTION') {
      sendResponse({ url: location.href, title: document.title, selectedText: extractReadableSelection(window.getSelection()),
        sensitiveFormDetected: hasSensitiveFormContext(document) });
    }
    if (message.type === 'MEMDEV_CLEAR_SELECTION') {
      window.getSelection()?.removeAllRanges();
      sendResponse({ cleared: true });
    }
  });
}
