const contentWindow = window as Window & { __memdevCaptureInstalled?: boolean };
if (!contentWindow.__memdevCaptureInstalled) {
  contentWindow.__memdevCaptureInstalled = true;
  chrome.runtime.onMessage.addListener((message: unknown, _sender: unknown, sendResponse: (response: unknown) => void) => {
    if (typeof message !== 'object' || message === null || !('type' in message) || message.type !== 'MEMDEV_READ_SELECTION') return;
    sendResponse({ url: location.href, title: document.title, selectedText: window.getSelection()?.toString() ?? '' });
  });
}
