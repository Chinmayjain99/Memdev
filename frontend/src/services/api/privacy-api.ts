import { privacySettingsSchema, type PrivacySettings } from '@memdev/contracts';
import { apiClient } from './client';

export const privacyApi = {
  get: () => apiClient.request<PrivacySettings>('/privacy-settings', { responseSchema: privacySettingsSchema }),
  save: (settings: PrivacySettings) => apiClient.request<PrivacySettings>('/privacy-settings', {
    method: 'PUT', body: settings, responseSchema: privacySettingsSchema,
  }),
};
