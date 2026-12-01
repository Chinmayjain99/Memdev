import {
  defaultPrivacySettings, privacyCategoryDefinitions, type PrivacyCategory, type PrivacySettings,
} from '@memdev/contracts';

export type BlockedReason = 'unsupported_scheme' | 'blocked_domain' | 'invalid_url';
export type UrlCheck = { allowed: true; url: URL } | {
  allowed: false; reason: BlockedReason; domain: string; category?: PrivacyCategory;
};

export function normalizeDomain(value: string): string | null {
  const candidate = value.trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))+$/i.test(candidate)) return null;
  try { return new URL(`https://${candidate}`).hostname === candidate && candidate.includes('.') ? candidate : null; }
  catch { return null; }
}

export function checkCaptureUrl(value: string, settings: PrivacySettings = defaultPrivacySettings): UrlCheck {
  let url: URL;
  try { url = new URL(value); } catch { return { allowed: false, reason: 'invalid_url', domain: value }; }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
    return { allowed: false, reason: 'unsupported_scheme', domain: url.hostname || value };
  }
  if (isPrivateOrLocalHost(url.hostname)) return { allowed: false, reason: 'blocked_domain', domain: url.hostname };
  for (const category of privacyCategoryDefinitions) {
    if (!settings.enabledCategories.includes(category.id)) continue;
    const domain = category.domains.find((candidate) => matchesDomain(url.hostname, candidate));
    if (domain) return { allowed: false, reason: 'blocked_domain', domain: url.hostname, category: category.id };
  }
  const customDomain = settings.customBlockedDomains.find((domain) => matchesDomain(url.hostname, domain));
  if (customDomain) return { allowed: false, reason: 'blocked_domain', domain: url.hostname };
  return { allowed: true, url };
}

export function matchesDomain(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

export function conservativePrivacySettings(cached?: PrivacySettings, additionalDomains: string[] = []): PrivacySettings {
  return {
    enabledCategories: [...new Set([...defaultPrivacySettings.enabledCategories, ...(cached?.enabledCategories ?? [])])],
    customBlockedDomains: [...new Set([...(cached?.customBlockedDomains ?? []), ...additionalDomains])],
  };
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  const octets = host.split('.').map(Number);
  if (octets.length === 4 && octets.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
    const [first, second] = octets;
    if (first === 10 || first === 127 || first === 0 || first === 169 && second === 254
      || first === 172 && second !== undefined && second >= 16 && second <= 31
      || first === 192 && second === 168) return true;
  }
  return host.includes(':') && (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || /^fe[89ab]/.test(host));
}

export function defaultBlockedSiteList(): string[] {
  return privacyCategoryDefinitions.flatMap((category) => category.domains);
}
