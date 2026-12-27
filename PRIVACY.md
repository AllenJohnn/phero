# Privacy Policy — PHERO

PHERO is designed so your conversations never leave your machine except to the AI provider tabs you already use.

## Data Processing

- **100% Local Processing**: Conversation extraction, Markdown rendering, local outline generation, and prompt formatting run entirely inside your browser.
- **No External Servers**: PHERO operates no backend servers, analytics, crash-reporting endpoints, or third-party trackers.
- **Same-Origin Provider Requests Only**: API capture uses your browser's existing session via same-origin `fetch(..., { credentials: 'include' })` directly on the provider tab you have open (`chatgpt.com`, `chat.openai.com`, `claude.ai`, `gemini.google.com`).

## Local Storage & Retention

- **IndexedDB (`phero_handoff_db`)**: Holds `.md` handoff parts temporarily during transfer between tabs. Records are deleted immediately once consumed by the destination tab, expire automatically after **5 minutes**, and are purged on browser startup (`chrome.runtime.onStartup`).
- **Session Storage (`chrome.storage.session`)**: Stores only lightweight handoff metadata (destination provider, tab ID, filenames, short prompt), the shared sanitized trace ring buffer, and latest tab-scoped verification report (hashes only, no message text or tokens). Cleared on browser restart; handoff metadata clears immediately upon consumption or expiry.
- **Minimal Permissions**: PHERO requests only `storage`, `scripting`, and explicit `host_permissions` for ChatGPT, Claude, and Gemini (`tabs` and `cookies` are not requested).
- **Local Storage (`chrome.storage.local`)**: Stores user preferences (`phero_settings`, `phero_delivery_mode`), the non-sensitive working ChatGPT pagination parameter name (`phero_chatgpt_cursor_param`), and—only in development builds when explicitly triggered by the user—sanitised structural samples (`phero_dev_recorded_sample`).

## Diagnostics & Logging

- Debug logging is **off by default**. Even when enabled, `Logger` redacts sensitive keys (`token`, `accessToken`, `cookie`, `authorization`, `password`, `secret`, `messages`, `content`, `text`, `code`, prompts).
- **Copy diagnostic info** exports only non-sensitive metadata (extension version, provider IDs, counts, error codes, and selector pass/fail lines). It never includes conversation text, cookies, or auth tokens.
- **Record sample** (development builds only) and `scripts/sanitize-sample.js` replace every string value with `"<str:N>"`, hash identifiers, and drop all token/cookie/header keys before saving.
