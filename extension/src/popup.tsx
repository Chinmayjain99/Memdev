import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { defaultPrivacySettings, privacyCategoryDefinitions, type CreateMemoryRequest, type Memory, type PrivacySettings, type PublicUser } from '@memdev/contracts';
import { makeCaptureDraft, parseTags, saveCaptureAndClearSelection, type PageContext } from './lib/capture';
import { saveApiBaseUrl } from './services/api';
import './popup.css';

type Envelope<T> = { ok: true; data: T } | { ok: false; error: string; status?: number };
type LocalQueueItem = { mutation: { mutationId: string; memoryId: string }; state: string; error?: string };
type State = { user: PublicUser | null; memories: (Memory & { localState: string })[]; queue: LocalQueueItem[]; apiBaseUrl: string; privacySettings: PrivacySettings; blockedSite: { domain: string; category?: string } | null };
type Draft = { context: PageContext; captureType: 'text' | 'url' };
const initialState: State = { user: null, memories: [], queue: [], apiBaseUrl: 'http://localhost:4000', privacySettings: defaultPrivacySettings, blockedSite: null };

async function send<T>(type: string, values: Record<string, unknown> = {}): Promise<T> {
  const reply = await chrome.runtime.sendMessage({ type, ...values }) as Envelope<T>;
  if (!reply?.ok) throw new Error(reply?.error ?? 'MemDev could not complete that action.');
  return reply.data;
}

function App() {
  const [state, setState] = useState(initialState);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [tags, setTags] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [register, setRegister] = useState(false);
  const [apiUrl, setApiUrl] = useState(state.apiBaseUrl);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function reload() {
    const next = await send<State>('GET_STATE');
    setState(next);
    setApiUrl(next.apiBaseUrl);
  }

  useEffect(() => {
    void (async () => {
      try {
        await reload();
        const pending = await send<{ context?: PageContext; payload?: CreateMemoryRequest; blockedSite?: { domain: string; category?: string; reason?: string }; error?: string } | null>('GET_PENDING_CAPTURE');
        if (pending?.error) setError(pending.error);
        if (pending?.blockedSite) setError(pending.blockedSite.reason ?? blockedMessage(pending.blockedSite.domain));
        if (pending?.context && pending.payload) {
          setDraft({ context: pending.context, captureType: 'text' });
          setTitle(pending.payload.title ?? '');
          setNote(pending.payload.manualNote ?? '');
          setTags(pending.payload.tags?.join(', ') ?? '');
        }
      } catch (cause) { setError(message(cause)); }
    })();
  }, []);

  async function act(action: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); }
    catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }

  async function readPage(captureType: 'text' | 'url') {
    const context = await send<PageContext>(captureType === 'text' ? 'READ_SELECTION' : 'READ_PAGE');
    setDraft({ context, captureType }); setTitle(''); setNote(''); setTags('');
  }

  async function save() {
    if (!draft) return;
    const payload = makeCaptureDraft(draft.context, { captureType: draft.captureType, title, manualNote: note, tags: parseTags(tags) }, state.privacySettings);
    await saveCaptureAndClearSelection(draft.captureType, draft.context.sourceTabId,
      () => send('SAVE_CAPTURE', { payload }),
      (tabId) => send('CLEAR_SELECTION', { tabId }));
    setDraft(null);
    setNotice('Saved on this device. It will sync when a connection is available.');
    await reload();
  }

  async function authenticate() {
    await send(register ? 'REGISTER' : 'SIGN_IN', { email, password, displayName });
    setPassword('');
    setNotice(register ? 'Account created and signed in.' : 'Signed in.');
    await reload();
  }

  const pending = state.queue.filter((item) => item.state === 'queued').length;
  const blocked = state.queue.filter((item) => item.state === 'blocked').length;
  const conflicts = state.queue.filter((item) => item.state === 'conflict' || item.state === 'invalid').length;

  return <main className="shell">
    <header className="topbar"><div className="brand-mark">M</div><div><strong>MemDev</strong><span>Private memory capture</span></div>
      <button className="quiet dashboard-link" disabled={busy} onClick={() => void act(async () => { await send('OPEN_DASHBOARD'); })}>Open dashboard</button>
      {state.user && <button className="quiet signout" disabled={busy} onClick={() => void act(async () => { await send('SIGN_OUT'); setState(initialState); setNotice('Signed out.'); })}>Sign out</button>}
    </header>

    {!state.user ? <section className="card auth-card">
      <p className="eyebrow">YOUR LIBRARY</p><h1>{register ? 'Create your account' : 'Sign in to MemDev'}</h1>
      <p className="muted">Captured items are stored locally under your account and sync when the API is available.</p>
      {register && <label>Name<input autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} /></label>}
      <label>Email<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
      <label>Password<input type="password" autoComplete={register ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      <button className="primary full" disabled={busy || !email || !password} onClick={() => void act(authenticate)}>{register ? 'Create account' : 'Sign in'}</button>
      <button className="link-button" onClick={() => setRegister((value) => !value)}>{register ? 'Already have an account? Sign in' : 'Create a MemDev account'}</button>
    </section> : <>
      <section className="welcome-row"><div><p className="eyebrow">SIGNED IN</p><strong>{state.user.email ?? state.user.displayName ?? 'Your account'}</strong></div>
        <button className="quiet" disabled={busy} onClick={() => void act(async () => { const result = await send<{ moreWork: boolean }>('SYNC_NOW'); await reload(); setNotice(result.moreWork ? 'Sync ran. More work will resume automatically.' : 'Everything is synchronized.'); })}>Sync now</button>
      </section>

    <section className="capture card">
        <div className="section-title"><div><p className="eyebrow">CAPTURE</p><h2>Save something useful</h2></div><span className="privacy-pill">Manual only</span></div>
        <div className="capture-actions">
          <button className="capture-choice" disabled={busy} onClick={() => void act(() => readPage('text'))}><span>“ ”</span><strong>Selected text</strong><small>Choose text on this page</small></button>
          <button className="capture-choice" disabled={busy} onClick={() => void act(() => readPage('url'))}><span>↗</span><strong>Current page</strong><small>Save its URL and title</small></button>
        </div>
        {draft && <form className="draft" onSubmit={(event) => { event.preventDefault(); void act(save); }}>
          <div className="draft-head"><div><span className="eyebrow">REVIEW BEFORE SAVING</span><strong>{draft.captureType === 'text' ? 'Selected text' : 'Web page'}</strong></div><button type="button" className="quiet" onClick={() => setDraft(null)}>Cancel</button></div>
          {draft.captureType === 'text' && <label>Selected text<textarea readOnly rows={4} value={draft.context.selectedText} /></label>}
          <p className="source-line" title={draft.context.url}>{draft.context.title || draft.context.url}</p>
          <label>Title <input maxLength={500} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
          <label>Note <textarea maxLength={20000} rows={3} value={note} onChange={(event) => setNote(event.target.value)} /></label>
          <label>Tags <input placeholder="typescript, api" value={tags} onChange={(event) => setTags(event.target.value)} /></label>
          <button className="primary full" disabled={busy}>Save to my library</button>
        </form>}
      </section>

      <section className="library-section">
        <div className="section-title"><div><p className="eyebrow">THIS DEVICE</p><h2>Recent memories</h2></div><span className="count">{state.memories.length}</span></div>
        {state.memories.length === 0 ? <div className="empty">Nothing saved yet. Captures stay on this device until sync succeeds.</div> : <div className="memory-list">
          {state.memories.slice(0, 12).map((memory) => <article className="memory" key={memory.id}>
            <div className="memory-top"><span className={`status ${memory.localState === 'synced' ? 'synced' : 'queued'}`}>{memory.localState === 'synced' ? 'Synced' : 'Queued'}</span>
              <button className="delete" title="Queue deletion" disabled={busy} onClick={() => void act(async () => { await send('DELETE_MEMORY', { id: memory.id }); await reload(); setNotice('Deletion queued for sync.'); })}>Delete</button></div>
            <h3>{memory.title || (memory.captureType === 'text' ? memory.selectedText?.slice(0, 90) : memory.pageTitle) || 'Saved memory'}</h3>
            <p>{memory.captureType === 'text' ? memory.selectedText?.slice(0, 150) : memory.sourceUrl}</p>
          </article>)}
        </div>}
        {(pending > 0 || blocked > 0 || conflicts > 0) && <div className="queue-summary"><strong>{pending} pending</strong>{blocked > 0 && <span>{blocked} blocked</span>}{conflicts > 0 && <span>{conflicts} need review</span>}</div>}
        {state.queue.filter((item) => item.state === 'blocked').map((item) => <div className="queue-item blocked-item" key={item.mutation.mutationId}>
          <span>Sensitive-site policy blocked this queued item. It remains local and will not be sent.</span>
          <div><button className="quiet" onClick={() => void act(async () => { await send('DISCARD_BLOCKED', { mutationId: item.mutation.mutationId }); await reload(); setNotice('Blocked local item and its queued changes were removed.'); })}>Remove local copy</button></div>
        </div>)}
        {state.queue.filter((item) => item.state === 'conflict' || item.state === 'invalid').map((item) => <div className="queue-item" key={item.mutation.mutationId}>
          <span>{item.state === 'conflict' ? 'A newer server version needs review.' : `This change was rejected: ${item.error ?? 'invalid'}.`}</span>
          <div><button className="quiet" onClick={() => void act(async () => { await send('RESOLVE_MUTATION', { mutationId: item.mutation.mutationId, resolution: 'use_server' }); await reload(); })}>Use server copy</button>
            {item.state === 'conflict' && <button className="quiet" onClick={() => void act(async () => { await send('RESOLVE_MUTATION', { mutationId: item.mutation.mutationId, resolution: 'retry_local' }); await reload(); setNotice('Your change was queued against the latest version.'); })}>Retry my change</button>}</div>
        </div>)}
      </section>
    </>}

    {state.blockedSite && <div className="feedback error" role="status">{blockedMessage(state.blockedSite.domain)}</div>}

    <details className="settings"><summary>Connection and privacy settings</summary>
      <label>API origin <input value={apiUrl} onChange={(event) => setApiUrl(event.target.value)} placeholder="https://api.example.com" /></label>
      <button className="secondary full" disabled={busy} onClick={() => void act(async () => { await saveApiBaseUrl(apiUrl); setNotice('API origin saved.'); await reload(); })}>Save API origin</button>
      <h3>Active privacy rules</h3>
      {privacyCategoryDefinitions.filter((category) => state.privacySettings.enabledCategories.includes(category.id))
        .map((category) => <p className="fine-print" key={category.id}><strong>{category.label}</strong>: {category.domains.join(', ')}</p>)}
      {state.privacySettings.customBlockedDomains.map((domain) => <p className="fine-print" key={domain}>Custom: {domain}</p>)}
      <p className="fine-print">A protected domain also covers its subdomains. Some form context may be blocked when detected; this check cannot identify every sensitive form. Manage categories and custom domains in the dashboard.</p>
      <button className="secondary full" disabled={busy} onClick={() => void act(async () => { await send('OPEN_DASHBOARD'); })}>Manage privacy settings</button>
    </details>

    {error && <div className="feedback error" role="alert">{error}</div>}
    {notice && <div className="feedback success" role="status">{notice}</div>}
    <footer>Selected content is captured only after you ask and confirm.</footer>
  </main>;
}

function blockedMessage(domain: string): string {
  return `Capture is disabled on this site by your privacy settings. Blocked domain: ${domain}.`;
}

function message(error: unknown): string { return error instanceof Error ? error.message : 'MemDev could not complete that action.'; }

createRoot(document.getElementById('root')!).render(<App />);
