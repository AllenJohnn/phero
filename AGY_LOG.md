# AGY_LOG — PHERO Overhaul Autonomous Run

Branch: `agy-overhaul` (branched from `origin/main` at `b626533`).

## Baseline
- `npm ci` clean install: 273 packages, 7 vulnerabilities (2 moderate, 3 high, 2 critical) before audit fix.
- `npm audit fix` (non-breaking): patched `vite` (`6.4.3` -> `6.4.6`) and transitive dependencies; 3 vulnerabilities remain in `vitest`/`@vitest/mocker`/`tinypool` (require breaking major `vitest@5.1.2`, not applied per rules).
- `npm test`: 16 test files, 77 tests passing (Vitest `3.2.7`, jsdom).
- `npm run build`: clean production build (`dist/popup`, `dist/content.js`, `dist/page-world.js`, `dist/background.js`).

## Decisions
1. **Base branch**: Branched `agy-overhaul` from `origin/main` (`b626533`, which includes PR #1 / `testing` merge with Claude network capture and `PROGRESS.md`), leaving local `main` untouched.
2. **Audit fixes**: Applied `npm audit fix` without `--force`. Left `vitest@3.x` in place to avoid breaking test runner changes.
3. **Logging & Privacy**: Logger and diagnostic exports will never store or log auth tokens, cookies, or message content.
4. **JavaScript + Vite**: Preserved plain JS, MV3, Vite multi-bundle build, React 18, and Tailwind 3.
5. **Playwright E2E Dependency**: Added `@playwright/test` (`^1.65.2`, Apache-2.0 license, devDependency only — zero runtime bundle impact) for extension e2e verification. Tested installed Google Chrome (`158.0.8127.108`), which ignores `--load-extension` in modern branded Chrome builds, and verified no pre-installed Playwright Chromium existed; installed Playwright's Chrome for Testing (`chromium-1255`) and confirmed `channel: 'chromium'` loads the MV3 service worker headless.

## Permissions Audit
- Existing `manifest.json` permissions: `storage`, `tabs`, `scripting`, `cookies`.
- Plan: Keep `storage`, `tabs`, `scripting`. Evaluate removing `cookies` once Claude capture moves into the content script with `credentials: 'include'`.
- No new `host_permissions` will be added.

## Assumptions & Unverified Live Behavior
- Cannot log into live ChatGPT, Claude, or Gemini accounts in this environment; all capture/attach flows are verified against sanitized fixtures and local mock servers in Playwright, with live verification steps documented in `MANUAL_QA.md`.

## Failures / Blocked Items
*(None yet — will record any blocked items or 3-attempt stop-and-preserve cases here.)*

## Future
- Migrate extension build to WXT / CRXJS / Plasmo.
- Upgrade Tailwind CSS to v4.
- Add Chrome Side Panel UI option alongside popup and floating pill.
- Official data-export (`.zip` / `conversations.json`) importer for ChatGPT/Claude.
- Optional summarization mode for ultra-long chats beyond destination file limits.
