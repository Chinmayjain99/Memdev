import { afterEach, describe, expect, it, vi } from 'vitest';
import { dashboardUrl, openDashboard } from './dashboard';

afterEach(() => vi.unstubAllGlobals());

describe('dashboard navigation', () => {
  it('opens the dashboard with a new-tab request', async () => {
    const createTab = vi.fn().mockResolvedValue({ id: 3, url: dashboardUrl });
    vi.stubGlobal('chrome', { tabs: { create: createTab } });

    await openDashboard();

    expect(new URL(dashboardUrl).pathname).toBe('/dashboard');
    expect(createTab).toHaveBeenCalledWith({ url: 'http://localhost:5173/dashboard' });
  });
});
