# MemDev browser extension

The extension is a Chrome/Chromium Manifest V3 React + TypeScript app. It reuses the existing `@memdev/contracts` workspace and backend Sync API. IndexedDB is the durable local store; `chrome.storage.local` holds the API origin, the last verified account ID for offline queue ownership, and a per-user cache of privacy settings. Passwords are used only for the active sign-in request, refresh credentials stay in the API's HttpOnly cookie, and access tokens remain in the service worker's memory.

## Build and load locally

1. From the repository root, run `npm ci` and `npm run build:extension`.
2. In Chrome/Chromium, open `chrome://extensions`, enable Developer mode, and choose **Load unpacked**.
3. Select `D:\CodexFiles\extension\dist` (or the equivalent repository path on your machine).
4. Copy the extension ID shown by the browser.
5. In `backend/.env`, set `AUTH_EXTENSION_ORIGIN=chrome-extension://<32-character-extension-id>` and restart the API. The backend accepts only that exact extension origin and the separately configured `AUTH_WEB_ORIGIN`.
6. In the extension's **Connection and privacy settings**, save the API origin. Confirm Chrome's permission prompt for that exact API origin, then sign in or create an account.

The unpacked extension ID must stay the same between reloads. For a stable local ID, load the same unpacked folder and retain the browser profile. Remote API origins must use HTTPS; `localhost` and `127.0.0.1` are allowed for development. `npm run dev:extension` rebuilds the unpacked output when files change; reload the extension from `chrome://extensions` to pick up a rebuilt service worker.

The popup stays a compact quick-action interface. Its **Open Dashboard** action opens the existing frontend's `/dashboard` route in a separate tab; it defaults to `http://localhost:5173/dashboard`. Unauthenticated users are redirected to the existing sign-in route. Set `VITE_MEMDEV_DASHBOARD_URL` when building the extension to use a different dashboard origin.

## Capture and privacy

- Click the extension button and choose **Selected text** or **Current page**. A browser context-menu item can open the selected-text review screen too. The user reviews the selection, source URL, title, note, and comma-separated tags before saving.
- Page title, URL, hostname, and capture time come from the active tab and the on-demand content script. The script is injected only after the user starts selected-text capture; it reads the current selection and title and does not scrape, monitor, or store page contents by itself.
- Banking, investment, payment, AI, selected government, application-host, and sensitive-form-context protections default on. Users can toggle categories and maintain custom blocked hostnames in dashboard Settings; domain rules match only exact hosts and subdomains. Local/private hosts, non-HTTP(S) pages, and credential-bearing URLs remain unsupported.
- Domain rules cannot identify every sensitive site, path, account state, or sensitive query parameter. Review content before saving and add private domains to the policy. Blocked queue items remain local and are not sent.
- The extension requests `activeTab`, `scripting`, `storage`, `alarms`, and `contextMenus`. API host access is optional and requested for the configured origin only. It does not request browsing history, broad page access at install time, or keystrokes.

## Local data and synchronization

Each authenticated user has a separate `memdev-<user UUID>` IndexedDB database. Version 1 stores memory records, pending mutations, and cursor metadata. Version 2 adds a tombstone store without clearing the existing stores. A local create and its stable UUID mutation ID commit together. Local deletes become queued version-aware deletes; an unsent create can be removed locally without ever reaching the server.

The sync worker resumes paginated bootstrap using the saved page token. It applies each page and token atomically, then commits the fixed cursor boundary only with the final page. Pull applies each page and its next cursor in one IndexedDB transaction. Incoming versions are reconciled monotonically and tombstones remain durable. Pull never sends client-generated revisit counters.

Queued create/update/delete payloads use the shared wire types. Pushes are limited to 25 distinct memories per request, preserve mutation IDs across retries, process each returned item independently, and retain conflicts for an explicit **Use server copy** or **Retry my change** choice. Transient network, rate-limit, and server failures use exponential retry capped at one hour. A one-minute alarm resumes due work after service-worker restarts. The worker serializes sync runs in process; the backend's per-user idempotency keys make a retry after an interrupted request safe.

Before reading selected text, before local queue writes, and before every push, the extension checks the current URL against the authenticated user's privacy settings. The settings cache is namespaced by verified account ID; when settings cannot be fetched, built-in categories are conservatively enabled and cached custom domains remain active. If a queued item's source URL cannot be established, the extension blocks transmission. Changing the policy and selecting **Sync now** rechecks blocked queue items. A blocked item can be removed locally with its queued changes without sending it. Form context checks are best-effort and inspect form labels, field names, and autocomplete metadata without reading entered values; they cannot detect every sensitive form.

## Authentication and dashboard compatibility

Extension authentication uses the existing email/password endpoints and server-issued JWT access tokens. The backend must explicitly allow the installed extension ID with `AUTH_EXTENSION_ORIGIN`. For that exact origin, auth routes retain the custom CSRF marker and exact-Origin check, and set a `SameSite=None; Secure; HttpOnly` rotating refresh cookie. Dashboard requests retain their existing `SameSite=Lax` cookie settings. CORS never uses a wildcard with credentials.

The extension does not persist passwords, refresh tokens, or access tokens. A service-worker restart loses the access token and refreshes through the HttpOnly cookie. The backend derives ownership from the token subject; extension storage is separately namespaced by the verified `/auth/me` user ID. Synced memories use the normal memory model and remain available to dashboard listing/search; dashboard changes and tombstones return through `/sync/changes`.

## Checks

From the repository root, run `npm run test:extension`, `npm run typecheck:extension`, `npm run lint:extension`, and `npm run build:extension`. The build output in `extension/dist` is generated and ignored by Git.

The extension does not yet include a browser-driven end-to-end test or conflict field-level merge UI. Conflicts require a user choice; the extension never silently overwrites the newer server version.
