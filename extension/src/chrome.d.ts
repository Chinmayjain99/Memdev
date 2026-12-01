declare const chrome: {
  runtime: {
    onInstalled: { addListener(callback: () => void): void };
    onStartup: { addListener(callback: () => void): void };
    onMessage: { addListener(callback: (message: unknown, sender: unknown, sendResponse: (response: unknown) => void) => boolean | void): void };
    sendMessage(message: unknown): Promise<unknown>;
    getURL(path: string): string;
  };
  action: { onClicked: { addListener(callback: (tab: ExtensionTab) => void): void } };
  tabs: {
    query(query: { active: boolean; currentWindow: boolean }): Promise<ExtensionTab[]>;
    create(properties: { url: string }): Promise<ExtensionTab>;
    sendMessage(tabId: number, message: unknown): Promise<unknown>;
  };
  scripting: { executeScript<T>(details: { target: { tabId: number }; func?: () => T; files?: string[] }): Promise<Array<{ result?: T }>> };
  storage: {
    local: { get(keys?: string | string[]): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void>; remove(keys: string | string[]): Promise<void> };
    session: { get(keys?: string | string[]): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void>; remove(keys: string | string[]): Promise<void> };
  };
  permissions: { request(permissions: { origins: string[] }): Promise<boolean>; contains(permissions: { origins: string[] }): Promise<boolean> };
  contextMenus: {
    create(properties: { id: string; title: string; contexts: string[] }): void;
    removeAll(callback?: () => void): void;
    onClicked: { addListener(callback: (info: { menuItemId: string; selectionText?: string }, tab?: ExtensionTab) => void): void };
  };
  alarms: { create(name: string, info: { periodInMinutes: number }): void; onAlarm: { addListener(callback: (alarm: { name: string }) => void): void } };
};
type ExtensionTab = { id?: number; url?: string; title?: string };
