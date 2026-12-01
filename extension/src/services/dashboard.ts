const dashboardBaseUrl = import.meta.env.VITE_MEMDEV_DASHBOARD_URL ?? 'http://localhost:5173';
export const dashboardUrl = new URL('/dashboard', dashboardBaseUrl).toString();

export function openDashboard(): Promise<ExtensionTab> {
  return chrome.tabs.create({ url: dashboardUrl });
}
