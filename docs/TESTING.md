# PHERO Testing Strategy

## Test Pyramid

| Layer | Tool | Location | Purpose |
| --- | --- | --- | --- |
| Unit & Component | Vitest + jsdom + React Testing Library | `tests/adapters`, `tests/core`, `tests/context`, `tests/content`, `tests/shared`, `tests/ui` | Pure logic, parsers, completeness verification, backoff, resume, round-trip I/O, packaging, UI states |
| Integration / Stress | Vitest stress matrix + `npm run eval` | `tests/adapters/chatgpt-stress.test.js`, `scripts/eval-matrix.mjs` | 100–5,000 message pagination, 429/500/401/network drop, resume, 45s lazy load |
| End-to-End | Playwright (headless Chromium MV3) | `tests/e2e/` | Real extension service worker, 12 MB chunked IDB transfer, all attach modes, stuck-banner recovery, zero third-party telemetry |
| Manual Live QA | Real Chrome + real accounts | `MANUAL_QA.md`, `docs/VERIFY-COMPLETENESS.md` | Live provider DOM/API checks and official `.zip` export comparison |

## Commands

```bash
npm run check          # ESLint + Vitest + Vite build + bundle-size gate
npm test               # Vitest unit & component tests (58+ files, 259+ tests)
npm run test:e2e       # Playwright MV3 extension E2E suite (15 tests)
npm run eval           # Automated capture evaluation matrix
npm run verify:export  # Compare SHA-256 report against official ChatGPT export
npm run demo           # Local mock provider server with 300-message sample chat
npm run package        # Build + create phero-<version>.zip
```

## Fixtures

All fixtures under `tests/fixtures/` are sanitized (no real user data, cookies, or tokens):
- `chatgpt-api-new.json`, `chatgpt-api-legacy.json`, `chatgpt-regenerated.json`
- `chatgpt-api-renamed-cursor.json`, `chatgpt-api-url-cursor.json`
- `claude-api.json`, `claude-branched-tools.json`, `claude-sample.html`, `claude-incomplete.html`
- `gemini-batchexecute.txt`, `gemini-sample.html`, `gemini-multiturn-complex.html`

## Current Verified Counts (v0.4.0)
- `npm test`: **60 test files, 264+ tests passing** (100% passing on Windows and Linux).
- `npm run test:e2e`: **15/15 Playwright E2E tests passing**.
- `npm run eval`: 100.0% COMPLETE across 50, 200, 1000, 3000 messages and flaky 429.
