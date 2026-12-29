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

## Visual Baselines & Accessibility (`tests/e2e/a11y-and-layout.spec.js`)
- `InterVariable` (`public/fonts/InterVariable-Latin.woff2`) is bundled and loaded across the popup (`tailwind.config.js` + `src/ui/styles/index.css`) and content-script Shadow DOMs (`manifest.json` `web_accessible_resources` + `ensureInterFontLoaded()` in `mount.js` and `injection-coordinator.js`).
- The spec waits for `document.fonts.ready` (and forces `InterVariable` loading) before taking screenshots.
- All `toHaveScreenshot` assertions capture fixed viewport sizes with fixed integer `clip` rectangles instead of element bounding boxes so PNG dimensions are identical across OSes (`popup-idle`: `340x520`, `popup-settings`: `340x1200`, popup states: `340x860`, `pill`: `220x70`, `banner-loading`: `220x70`, `banner-warning`: `380x200`).
- **Canonical baseline OS:** `win32` (Windows). Currently `toHaveScreenshot` assertions run only when `process.platform === VISUAL_BASELINE_PLATFORM` (`'win32'`, overridable via `PHERO_VISUAL_BASELINE_PLATFORM`) so cross-OS font rasterization (DirectWrite vs. FreeType) and native `<select>`/`<input>` rendering do not break Linux runs.
- `axe-core` (dark & light, WCAG 2A/2AA), keyboard (`Tab` focus + `Escape` close), and responsive layout overlap (`360`/`768`/`1280px`) checks run on **every OS**.
- To switch canonical baselines to Linux: download the `linux-visual-baselines` artifact produced by the `linux-visual-baselines` job in `.github/workflows/ci.yml` (or regenerate with `npm run test:e2e:update -- tests/e2e/a11y-and-layout.spec.js` inside Linux / `mcr.microsoft.com/playwright` / WSL), replace the PNGs under `tests/e2e/a11y-and-layout.spec.js-snapshots/`, set the GitHub repository variable `PHERO_VISUAL_BASELINE_PLATFORM=linux` (and update `VISUAL_BASELINE_PLATFORM` default in `tests/e2e/a11y-and-layout.spec.js`), and commit the updated PNGs. Note: CI never auto-commits baselines.

## Mutation Testing Summary (StrykerJS + Vitest Runner, v0.7.0)
Configured in `stryker.config.json` + `vitest.stryker.config.js` (scoped to `src/adapters/chatgpt/completeness.js`, `src/adapters/chatgpt/api-pagination.js`, `src/core/capture/role-counts.js`; `StringLiteral` excluded to focus on decision logic).

| File | Before | After | Killed / Survived / No Cov | Notes |
| --- | ---: | ---: | --- | --- |
| `src/core/capture/role-counts.js` | 57.69% (66.96% cov) | **97.69%** (98.45% cov) | 127 / 2 / 1 | Added `tests/core/role-counts.test.js`; remaining `ArrayDeclaration` defaults are equivalent; `role !== 'tool'` subsequently killed by adding 2nd tool turn |
| `src/adapters/chatgpt/api-pagination.js` | 62.18% (65.22% cov) | **78.24%** (78.65% cov) | 151 / 41 / 1 | Added `tests/adapters/api-pagination.test.js`; remaining survivors are mostly defensive `OptionalChaining` guards caught by `try/catch` |
| `src/adapters/chatgpt/completeness.js` | _Not completed on Windows_ | _Deferred to Linux_ | — | Initial combined run (`1,212` mutants) hung on Windows Vitest worker teardown; covered by 16 unit + 400 `fast-check` property runs + 200 chaos runs |

## Current Verified Counts (v0.7.0)
- `npm test`: **77 test files, 343 tests passing** (fresh `rm -rf dist && npm test` verified; coverage: Statements **77.65%**, Branches **69.14%**, Functions **75.23%**, Lines **79.79%** with `lines: 79` gate).
- `npm run test:e2e`: **33/33 Playwright E2E tests passing** (0 failed, 0 skipped; includes 10k soak/chaos, idle cleanup, and lazy adapter chunk loading).
- `npm run audit:prod`: **0 production vulnerabilities**.
