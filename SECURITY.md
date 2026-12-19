# Security Policy — PHERO

## Reporting Security Issues

If you discover a security or privacy vulnerability in PHERO (for example, accidental token/message logging, cross-tab handoff leakage, or unsafe DOM injection):

1. **Do not** open a public issue containing real tokens, session cookies, or private conversation transcripts.
2. Open a private security advisory on GitHub (`Security` → `Advisories` → `Report a vulnerability` on `AllenJohnn/phero`) or contact the repository maintainer directly with reproduction steps and a sanitized diagnostic snapshot.
3. We aim to acknowledge reports within 72 hours and ship a fix before public disclosure.

## Extension Permissions & Justification

PHERO follows the principle of least privilege under Chrome Manifest V3:

| Permission / Host | Why It Is Needed |
| --- | --- |
| `storage` | Persist user options (`chrome.storage.local`), lightweight handoff metadata (`chrome.storage.session`), and non-sensitive pagination parameter caching. |
| `tabs` | Query the active provider tab from the popup and open/target the specific destination tab created for a handoff (keyed by `tabId` so unrelated tabs are never touched). |
| `scripting` | Inject `content.js` on demand if the user opens PHERO on a provider tab that was already open before extension install/reload. |
| `https://chatgpt.com/*`, `https://chat.openai.com/*` | Read and inject conversations on ChatGPT tabs. |
| `https://claude.ai/*` | Read and inject conversations on Claude tabs. |
| `https://gemini.google.com/*` | Read and inject conversations on Gemini tabs. |

## Dependency Hygiene & `npm audit`

All runtime dependencies (`react`, `react-dom`) report **0 vulnerabilities**.

Development-only advisories reported by `npm audit` (never bundled into `dist/` or shipped in the Chrome extension):
- `vitest` / `@vitest/mocker` / `tinypool`: 3 test-runner advisories requiring a breaking major upgrade (`vitest@5.x`), intentionally held at `3.x` to avoid breaking the jsdom/test harness.
- `@vitejs/plugin-react` / `@babel/*` / `semver`: transitive build-time dev dependencies.

## Permissions Explicitly Excluded

- **No `cookies` permission**: Removed after moving Claude capture into same-origin content-script `fetch` (`credentials: 'include'`).
- **No `<all_urls>`**: PHERO runs only on the supported AI provider origins.
- **No remote code**: All UI and logic are bundled locally via Vite; no external scripts or `eval`.
- **No auto-send**: PHERO attaches `.md` files and populates the composer, leaving final review and submission to the user.
