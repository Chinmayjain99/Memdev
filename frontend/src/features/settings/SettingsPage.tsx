import { Button } from '../../components/common/Button';
import { useEffect, useState } from 'react';
import { defaultPrivacySettings, privacyCategoryDefinitions, privacySettingsSchema, type PrivacySettings } from '@memdev/contracts';
import { useAuth } from '../../app/providers/AuthProvider';
import { ApiError } from '../../services/api/client';
import { ErrorState } from '../../components/common/States';
import { privacyApi } from '../../services/api/privacy-api';

export function SettingsPage() {
  const { user, logout, logoutAll } = useAuth();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [privacy, setPrivacy] = useState<PrivacySettings>(defaultPrivacySettings);
  const [domainInput, setDomainInput] = useState('');
  const [privacyError, setPrivacyError] = useState('');
  const [privacyNotice, setPrivacyNotice] = useState('');
  const [privacyLoading, setPrivacyLoading] = useState(true);
  useEffect(() => {
    void privacyApi.get().then(setPrivacy)
      .catch((cause: unknown) => setPrivacyError(cause instanceof ApiError ? cause.message : 'Could not load privacy preferences.'))
      .finally(() => setPrivacyLoading(false));
  }, []);
  async function signOutAll() {
    setError(''); setPending(true);
    try { await logoutAll(); }
    catch (cause) { setError(cause instanceof ApiError ? cause.message : 'Could not sign out of all sessions.'); }
    finally { setPending(false); }
  }
  async function savePrivacy(next: PrivacySettings) {
    setPrivacyError(''); setPrivacyNotice('');
    const parsed = privacySettingsSchema.safeParse(next);
    if (!parsed.success) { setPrivacyError('Enter valid domain names, such as private.example.com.'); return; }
    try { setPrivacy(await privacyApi.save(parsed.data)); setPrivacyNotice('Privacy preferences saved.'); }
    catch (cause) { setPrivacyError(cause instanceof ApiError ? cause.message : 'Could not save privacy preferences.'); }
  }
  return <>
    <p className="eyebrow">ACCOUNT</p>
    <h1>Settings</h1>
    <section className="panel">
      <h2>Profile</h2>
      <p>{user?.displayName ?? user?.email ?? 'Your account'}</p>
      <Button type="button" onClick={() => void logout().catch(() => undefined)}>Log out</Button>
      <h2>Sessions</h2>
      <p className="hint">Sign out this browser or revoke every active session for your account.</p>
      {error && <ErrorState>{error}</ErrorState>}
      <Button type="button" disabled={pending} onClick={() => void signOutAll()}>{pending ? 'Signing out…' : 'Log out of all sessions'}</Button>
    </section>
    <section className="panel">
      <h2>Privacy Protection</h2>
      <p className="hint">Rules are checked before capture and sync. Form detection is a best-effort warning layer; review sensitive pages carefully.</p>
      {privacyLoading && <p className="hint">Loading privacy preferences…</p>}
      {privacyCategoryDefinitions.map((category) => <label className="privacy-category" key={category.id}>
        <input type="checkbox" checked={privacy.enabledCategories.includes(category.id)} disabled={privacyLoading}
          onChange={(event) => {
            const enabledCategories = event.target.checked
              ? [...privacy.enabledCategories, category.id]
              : privacy.enabledCategories.filter((id) => id !== category.id);
            void savePrivacy({ ...privacy, enabledCategories });
          }} />
        <span><strong>{category.label}</strong><small>{category.description}{category.domains.length ? ` Domains: ${category.domains.join(', ')}.` : ''}</small></span>
      </label>)}
      <h3>Custom blocked domains</h3>
      <p className="hint">A domain also covers its subdomains. Enter a hostname, not a URL.</p>
      <div className="custom-domain-form">
        <input aria-label="Custom blocked domain" value={domainInput} onChange={(event) => setDomainInput(event.target.value)} placeholder="private.example.com" />
        <Button type="button" disabled={!domainInput.trim() || privacyLoading} onClick={() => {
          const domain = domainInput.trim().toLowerCase();
          if (!privacySettingsSchema.safeParse({ ...privacy, customBlockedDomains: [...privacy.customBlockedDomains, domain] }).success) {
            setPrivacyError('Enter a valid domain name, such as private.example.com.'); return;
          }
          setDomainInput(''); void savePrivacy({ ...privacy, customBlockedDomains: [...new Set([...privacy.customBlockedDomains, domain])] });
        }}>Add domain</Button>
      </div>
      <ul>{privacy.customBlockedDomains.map((domain) => <li key={domain}>{domain} <Button type="button" disabled={privacyLoading}
        onClick={() => void savePrivacy({ ...privacy, customBlockedDomains: privacy.customBlockedDomains.filter((item) => item !== domain) })}>Remove</Button></li>)}</ul>
      {privacyError && <ErrorState>{privacyError}</ErrorState>}
      {privacyNotice && <p role="status" className="hint">{privacyNotice}</p>}
    </section>
  </>;
}
