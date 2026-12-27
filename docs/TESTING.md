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
npm test               # Vitest unit, drift, fuzz & chaos tests (68 files, 287 tests)
npm run coverage       # Vitest with V8 coverage summary
npm run test:e2e       # Playwright MV3 extension E2E suite (25 tests)
npm run eval           # Automated capture evaluation matrix
npm run verify:export  # Compare SHA-256 report against official ChatGPT export
npm run demo           # Local mock provider server with 300-message sample chat
npm run package        # Build + create phero-<version>.zip
```

## New Suites (v0.5.0)
- `tests/drift/selector-drift.test.js` & `tests/drift/api-drift.test.js` (5 API shape-change fixtures + Claude drift + `SELECTOR_MISSING:<name>`).
- `tests/fuzz/markdown-fuzz.test.js` (500 seeded `fast-check` runs + 5 MB single message round-trip).
- `tests/fuzz/import-fuzz.test.js` (malformed JSON, mapping cycles, 200 MB streaming temp export).
- `tests/fuzz/capture-chaos.test.js` (200 seeded fault runs asserting never a false `COMPLETE`).
- `tests/e2e/claude-gemini-capture.spec.js`, `tests/e2e/a11y-and-layout.spec.js` (`axe-core` + 360/768/1280px checks), `tests/e2e/chaos-and-perf.spec.js` (handoff chaos + 5,000-msg `PerformanceObserver`).

## Fixtures

All fixtures under `tests/fixtures/` are sanitized (no real user data, cookies, or tokens):
- `chatgpt-api-new.json`, `chatgpt-api-legacy.json`, `chatgpt-regenerated.json`
- `chatgpt-api-renamed-cursor.json`, `chatgpt-api-url-cursor.json`
- `claude-api.json`, `claude-branched-tools.json`, `claude-sample.html`, `claude-incomplete.html`
- `gemini-batchexecute.txt`, `gemini-sample.html`, `gemini-multiturn-complex.html`

## Content Script Timing (`document_idle` vs `document_start`, v0.5.1)
Switched `manifest.json` `content_scripts[0].run_at` from `"document_start"` to `"document_idle"`.
- No remaining code depends on `document_start` (legacy `window.fetch` monkey-patch `page-world.js` was removed in v0.2).
- `dist/content.js` (~320 KB) no longer executes synchronously before DOM construction / First Paint.
- Verified against mock ChatGPT pages (`chatgpt-capture.spec.js`): pill attaches and captures 1,500-message paginated API chat + top-of-chat seeded DOM fallback cleanly in **8.1s** combined (2/2 passing).
- Full page-load CWV delta on live ChatGPT/Claude/Gemini tabs remains a manual browser check (`MANUAL_QA.md`).

## Current Verified Counts (v0.5.0)
- `npm test`: **68 test files, 287 tests passing** (100% passing on Windows and Linux).
- `npm run coverage` (V8): Statements **79.87%**, Branches **68.99%**, Functions **81.70%**, Lines **79.87%**.
- `npm run test:e2e`: **25/25 Playwright E2E tests passing**.
- `npm run eval`: 100.0% COMPLETE across 50, 200, 1000, 3000 messages and flaky 429.
