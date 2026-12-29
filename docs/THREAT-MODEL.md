# PHERO Threat Model (v0.7.0)

Code-verified security and privacy threat model for the PHERO Chrome Manifest V3 extension. Every mitigation claim below maps directly to an inspected source file and line range.

## 1. Assets

| Asset | Sensitivity | Where It Lives | Retention |
| --- | --- | --- | --- |
| User & assistant conversation text | High (may contain PII, source code, secrets) | In-memory during capture; transiently in IndexedDB (`phero_handoff_db`) during cross-tab transfer; user-initiated `.md`/`.json` downloads | Deleted after destination attach, 5-min sliding TTL / 30-min hard cap, browser startup purge, or **Clear all PHERO data now** |
| Provider session cookies / Bearer tokens | Critical | Owned by the browser tab's origin cookie jar & `/api/auth/session` response during active ChatGPT capture | **Never persisted** to storage, logs, trace, reports, or exported Markdown |
| Message / conversation IDs & page URLs | Medium (linkable metadata) | In-memory during capture; hashed before inclusion in verification reports | SHA-256 hashes only in reports |
| Extension settings & selector health | Low | `chrome.storage.local` (`phero_settings`, `phero_selector_health`) | Until cleared by user |

## 2. Trust Boundaries

1. **Host page DOM / JS ↔ Content script (isolated world):** Host pages are untrusted input (may contain adversarial model output, XSS payloads, or mutated DOM). Content scripts execute in Chrome's isolated world and communicate via `chrome.runtime.sendMessage`.
2. **Content script ↔ Background MV3 service worker:** Internal extension IPC boundary (`<= 1 MB` chunked messages).
3. **Background service worker ↔ Destination tab:** Transfer scoped by `destinationProvider` and `targetTabId`, guarded by TTL/hard-cap checks.
4. **Extension ↔ External network:** Extension performs **only** same-origin requests from the active provider tab (`chatgpt.com`, `chat.openai.com`, `claude.ai`, `gemini.google.com`) with zero backend or third-party endpoints.
5. **User ↔ Exported artifacts (`.md`, `.json`, test reports):** Files downloaded or copied by the user may be shared publicly (e.g., GitHub issues) or fed back into another LLM.

## 3. Attackers & Threat Scenarios

| Attacker | Goal | Exposure |
| --- | --- | --- |
| **Malicious / compromised AI web page or prompt-injected output** | XSS inside extension UI, fake front matter/verdicts in exported `.md`, spoofing instructions in destination chat | Renders untrusted text inside Shadow DOM banners or passes model output through Markdown renderer & continuation prompt |
| **Other installed browser extension** ("prompt poaching" pattern, e.g. Urban VPN incident) | Harvest prompts/responses from AI tabs or read extension artifacts | Any extension with broad host permissions can inspect page DOM/downloads independently of PHERO |
| **Local malware / shared OS profile** | Read Chrome profile storage, IndexedDB, or downloaded `.md` files | Disk access bypasses browser sandbox |
| **Compromised npm dependency** | Supply-chain code execution in build or runtime | PHERO has only 2 runtime deps (`react`, `react-dom`); devDeps stay out of `dist/` |

## 4. Mitigations Verified in Code

| Mitigation | Verification (`file:line`) |
| --- | --- |
| **Minimal permissions (no `"tabs"`, no `"cookies"`, no `<all_urls>`)** | `manifest.json:7-16` — `permissions: ["storage", "scripting"]` and explicit 4-host `host_permissions` only |
| **No remote code, CDN fonts, or third-party hosts** | `manifest.json:60-72` (local `fonts/InterVariable-Latin.woff2` only); `tests/shared/csp-and-remote-code.test.js`; `tests/e2e/privacy-telemetry.spec.js` |
| **No auth token / cookie persistence** | Tokens are used in-memory for same-origin `fetch` only; `src/shared/logger.js:1` (`SENSITIVE_KEY_PATTERN`) and `src/background/trace-store.js:10` (`SENSITIVE_FIELDS`) strip `token`, `accessToken`, `cookie`, `authorization`, `password`, `secret`, `content`, `text`, `prompt` keys |
| **No console chat-text logging with debug off** | `src/shared/logger.js:19-38` — `Logger.enabled = false` by default; `info()` and `warn()` return early when disabled |
| **Hashes only in verification reports** | `src/adapters/chatgpt/verification-report.js:116-172` — exports `firstMessageIdHash`, `lastMessageIdHash`, and `messageIdHashes` via `sha256HexSync()`; zero raw message IDs, tokens, or message text |
| **IPC message slimming before verification** | `src/core/capture/verifier-client.js:13-51` — `stripMessageForIpc()` strips message bodies before sending to background verifier |
| **`textContent`-only banner rendering (XSS defense)** | `src/content/injection-coordinator.js:304-305` (`showStatusBanner`) and `361` (`showFallbackBanner`) assign dynamic strings solely via `.textContent`, never interpolated into `innerHTML` |
| **Dynamic Markdown code fences** | `src/core/context/markdown-renderer.js:5-13` — `getSafeFence()` picks backtick run length exceeding any fence inside message code |
| **Ephemeral handoff TTL & 30-min hard cap** | `src/core/storage/session.js:3-22` — `HANDOFF_DEFAULT_TTL_MS = 5 * 60 * 1000`, `HANDOFF_HARD_CAP_MS = 30 * 60 * 1000` |
| **Startup & manual purge** | `src/background/index.js:18-22` invokes `handoffManager.purgeAllOnStartup()`; popup Options exposes **Clear all PHERO data now** |
| **Zero auto-send on destination** | `src/shared/file-attach.js` & `InjectionCoordinator` attach files/prompt and stop for explicit user review before pressing Send |
| **Fail-closed `COMPLETE` verdicts** | `src/adapters/chatgpt/completeness.js` never marks missing/unknown metadata as `COMPLETE` |
| **Production dependency minimization** | `package.json` runtime `dependencies`: only `react` and `react-dom`; `npm run audit:prod` enforced (Part C3) |

## 5. Gaps Found & Residual Risks

- **Known gap tracked for C2:** `Logger.error(msg, err)` (`src/shared/logger.js:39-42`) logs `err.message` verbatim; if a thrown error message accidentally contained a token, it would not be redacted. `trace-store.js:64` also allows `entry.message` strings without pattern-based token scrubbing. Hardened and tested in Part C2.
- **Known gap tracked for C2:** Exported Markdown front-matter / prompt-instruction boundary escaping for untrusted message lines starting with `---` or `=== INSTRUCTIONS ===` is verified and tested in Part C2.
- **Residual risk — other extensions:** Chrome allows any other extension granted host permissions on ChatGPT/Claude/Gemini to read the DOM and intercept user input regardless of PHERO's isolation. Users should audit installed extensions.
- **Residual risk — OS/profile compromise:** Local malware with access to Chrome's user data directory or Downloads folder can read unencrypted browser storage and downloaded `.md` files.
- **Residual risk — undocumented provider endpoints:** Providers may alter internal endpoints or Terms of Service; offline official-export import (`conversation-io.js`) provides a zero-endpoint alternative.
- **Residual risk — `web_accessible_resources`:** Exposes `fonts/InterVariable-Latin.woff2` (non-sensitive OFL font) only to the 4 matching AI provider origins (`manifest.json:60-72`).
