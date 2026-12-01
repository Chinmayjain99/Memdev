export const dashboardUrl = import.meta.env.VITE_MEMDEV_DASHBOARD_URL ?? 'http://localhost:5173';

export function openDashboard(): Promise<ExtensionTab> {
  return chrome.tabs.create({ url: dashboardUrl });
}
