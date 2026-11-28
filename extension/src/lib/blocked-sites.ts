const defaultBlockedDomains = [
  'bankofamerica.com', 'capitalone.com', 'chase.com', 'citi.com', 'discover.com',
  'paypal.com', 'venmo.com', 'wellsfargo.com', 'americanexpress.com', 'cash.app', 'stripe.com',
];

export type BlockedReason = 'unsupported_scheme' | 'blocked_domain' | 'invalid_url';
export type UrlCheck = { allowed: true; url: URL } | { allowed: false; reason: BlockedReason };

export function normalizeDomain(value: string): string | null {
  const candidate = value.trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!candidate || candidate.length > 253 || candidate.includes('/') || candidate.includes(':')) return null;
  try { return new URL(`https://${candidate}`).hostname === candidate ? candidate : null; }
  catch { return null; }
}

export function checkCaptureUrl(value: string, extraBlockedDomains: string[] = []): UrlCheck {
  let url: URL;
  try { url = new URL(value); } catch { return { allowed: false, reason: 'invalid_url' }; }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
    return { allowed: false, reason: 'unsupported_scheme' };
  }
  if (isPrivateOrLocalHost(url.hostname)) return { allowed: false, reason: 'blocked_domain' };
  const blocked = [...defaultBlockedDomains, ...extraBlockedDomains]
    .map(normalizeDomain).filter((domain): domain is string => domain !== null);
  if (blocked.some((domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`))) {
    return { allowed: false, reason: 'blocked_domain' };
  }
  return { allowed: true, url };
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

export function defaultBlockedSiteList(): string[] { return [...defaultBlockedDomains]; }
