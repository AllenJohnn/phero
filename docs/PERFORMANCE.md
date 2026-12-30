# PHERO Performance Measurements (v0.5.2 → v0.6.0 → v0.7.0)

**Updated:** 2026-12-29  
**Environment:** Headless Chromium (Playwright) & Node v24.11.0, Windows, production build (`npm run build`), 100% mocked local routes (`MAP * ~NOTFOUND`).

## Bundle Sizes

| Artifact | v0.5.2 | v0.6.0 | v0.7.0 | Budget | Status |
| --- | ---: | ---: | ---: | ---: | --- |
| `dist/content.js` | 326,605 B | 327,475 B | **219,034 B** | 331,279 B | **PASS (-33.1%, 112.2 KB headroom)** |
| `dist/chunks/adapter-chatgpt.js` | — | — | 106,820 B (28.5 kB gz) | Lazy ES chunk | Loaded on ChatGPT only |
| `dist/chunks/adapter-claude.js` | — | — | 63,420 B (18.4 kB gz) | Lazy ES chunk | Loaded on Claude only |
| `dist/chunks/adapter-gemini.js` | — | — | 56,840 B (16.3 kB gz) | Lazy ES chunk | Loaded on Gemini only |
| `dist/background.js` | 236,941 B | 237,099 B | **238,700 B** | 260,000 B | PASS (+21.3 KB headroom) |
| `dist/assets/popup-*.js` | 351,649 B | 354,381 B | **354,463 B** | 420,000 B | PASS (+65.5 KB headroom) |
| `dist/assets/popup-*.css` | 23,500 B | 19,181 B | **19,181 B** | — | -18.5% vs v0.5.2 |
| `dist/fonts/InterVariable-Latin.woff2` | — | 49,084 B | 49,084 B | — | Local static asset (OFL, zero CDN) |

## Part B Optimization Benchmarks (Before → After)

| Benchmark | Before (v0.6.0) | After (v0.7.0) | Change |
| --- | ---: | ---: | --- |
| `dist/content.js` initial script size | 327,475 B | **219,034 B** | **-108,441 B (-33.1%)** |
| 5,000-msg API capture (default polite delay) | 6,166.5 ms (**811 msgs/s**) | — (rate-limit dominated) | Polite `interPageDelayMs` preserved |
| 5,000-msg API capture (CPU-only, `sleepFn: noop`) | 59.3 ms (**84,348 msgs/s**) | **58.9 ms (84,938 msgs/s)** | Best runs `45.9 → 40.6 ms` (shared `TextEncoder` + SHA-256 buffer reuse) |
| 12 MB handoff chunk write / read (in-memory store) | 71.2 ms (`168.6 MB/s`) / 44.3 ms (`270.6 MB/s`) | **43.8 ms (`274.1 MB/s`) / 24.3 ms (`493.6 MB/s`)** | **+63% write / +82% read** (`512 KB` chunks) |
| 50 MB handoff chunk write / read (in-memory store) | 230.9 ms (`216.5 MB/s`) / 139.1 ms (`359.4 MB/s`) | **179.0 ms (`279.3 MB/s`) / 88.8 ms (`563.2 MB/s`)** | **+29% write / +57% read** (`512 KB` chunks, single `readwrite` tx in IDB) |
| 20 MB chunked transport IPC messages | 81 messages (`256 KB` chunks) | **41 messages (`512 KB` chunks)** | **-49% IPC round-trips** (all `<= 1 MB` cap) |
| `handoff-idb.test.js` (12 MB+ real fake-IDB) | ~1,500 ms | **~699 ms** | **-53%** (1 `readwrite` tx/chunk vs 3–4 open/close cycles) |
| Worst-case attach failure (with file input) | 18.0 s (`6s + 6s + 6s`) | **9.0 s (`6s + 1.5s + 1.5s`)** | **-50%** (keeps 6 s primary ceiling for late chips at 3 s) |
| Worst-case attach failure (no file input) | 12.0 s (`6s + 6s`) | **7.5 s (`6s + 1.5s`)** | **-37.5%** (immediate bail to `paste`) |

## Historical Runtime Comparison: v0.5.2 vs v0.6.0

Measured back-to-back in identical headless Chromium with 3 trials each (median reported, raw trials in parentheses; same `#root > *` popup-visible selector for both versions).

| Metric | v0.5.2 (`e7fef67`) | v0.6.0 (`main`) | Delta | Notes |
| --- | ---: | ---: | ---: | --- |
| Popup `DOMContentLoaded` | **44 ms** (47, 43, 44) | **45 ms** (48, 43, 45) | +1 ms | `chrome-extension://<id>/src/ui/popup/index.html` |
| Popup open → `#root > *` visible | **96 ms** (135, 92, 96) | **122 ms** (134, 93, 122) | +26 ms | Local Inter woff2 + `theme.js` |
| Page `DCL` / `load` (`document_idle`) | **39 ms / 71 ms** | **41 ms / 74 ms** | +2 / +3 ms | Mock ChatGPT page (`MAP * ~NOTFOUND`) |
| Pill mount wall (`#phero-floating-host`) | **114 ms** (114, 90, 192) | **125 ms** (125, 105, 195) | +11 ms | Shadow DOM + shared `tokens.css` |
| Pill mount post-`load` | **43 ms** (43, 55, 41) | **51 ms** (51, 65, 48) | +8 ms | Includes initial `data-theme` resolution |
| 5,000-message mock capture time | — | **6,564 ms** | — | 50 paginated pages, `COMPLETE` verdict verified |
| 5,000-message heap delta | — | **+12.44 MB** | — | Budget `< 120 MB` (`chaos-and-perf.spec.js`) |
| 5,000-message long tasks (`> 50 ms`) | — | **0** (max `0 ms`) | — | Progress UI throttled to `<= 4 updates/s` (250 ms) |

## Responsiveness & Idle Cleanup
- **Lazy adapter chunks (B1):** Content script injects only the lightweight core shell (`219 KB`); provider adapters load dynamically via `import(chrome.runtime.getURL('chunks/adapter-<id>.js'))`.
- **Progress throttling:** Both `Popup.jsx` and `FloatingPill.jsx` throttle non-urgent progress events to `<= 4 per second` (`250 ms`), while allowing stage-change/stop warnings immediately.
- **Memoization:** `CaptureProgressPanel` and `CaptureSummaryCard` are wrapped in `React.memo`.
- **Idle cleanup (B5):** Verified via `tests/e2e/idle-cleanup.spec.js` that `MutationObserver` count returns to baseline after completion, Cancel, and Finish now.
- **Motion:** All UI transitions are `<= 180 ms` (`120 ms` fast / `180 ms` base) and collapse to `0.01 ms` under `@media (prefers-reduced-motion: reduce)`.

## v0.7.2 Fast Path & Bundle Measurements (2026-12-29)

| Metric | v0.7.1 (before) | v0.7.2 (after) | Notes |
| --- | ---: | ---: | --- |
| 632-raw v2 chat (3 pages, CPU + mock API) | Hung / fell into legacy + 3 min DOM scroll | **65.1 ms** (**9,713 msgs/s**) | Fast path (`has_previous_page === false`, tail == `current_node`, unique IDs); zero legacy calls, zero DOM scroll |
| 632-raw v2 chat (full Chromium E2E + `.md` export) | Hung (> 60 s) | **4.1 s total** | Includes browser launch, capture (`< 6 s` target), `.md` download, interleaved check, Deep verify cancel |
| 5,000-msg v2 chat (20 pages, CPU + mock API) | 58.9 ms (84,938 msgs/s) | **36.9 ms** (**135,400 msgs/s**) | Fast path, zero blocking legacy cross-check |
| `dist/content.js` | 219,523 B | **223,488 B** | Budget `331,279 B` (**107.8 KB headroom**) |
| `dist/background.js` | 242,864 B | **254,058 B** | Budget `260,000 B` (**5.9 KB headroom**) |
| `dist/assets/popup-*.js` | 358,355 B | **370,642 B** | Budget `420,000 B` (**49.4 KB headroom**) |

## v0.8.0 Lean Release Measurements (2026-12-30)

Measured on Node v24.11.0 / headless Chromium (Windows, production build `npm run build`, mocked local routes):

| Metric | Before (v0.7.4) | After (v0.8.0) | Delta / Notes |
| --- | ---: | ---: | --- |
| `dist/assets/popup-*.js` | 378,150 B | **195,622 B** | **-48.3%** (`AdapterRegistry` & `handoff-launcher` removed; `OptionsPanel` lazy-loaded at 6,579 B) |
| `dist/content.js` | 224,150 B | **216,368 B** | **-3.5%** (`FloatingPill` trimmed 547→188 lines, `QuickSwitcher` deleted) |
| `dist/background.js` | 87,518 B | **86,190 B** | **-1.5%** (**< 100 KB**; down from 254,058 B in v0.7.2) |
| `dist/chunks/adapter-chatgpt.js` | 128,598 B | **128,325 B** | Lazy ES chunk (ChatGPT only) |
| `dist/chunks/adapter-claude.js` | 64,314 B | **64,314 B** | Lazy ES chunk (Claude only) |
| `dist/chunks/adapter-gemini.js` | 57,742 B | **57,742 B** | Lazy ES chunk (Gemini only) |
| Popup open → interactive (`No conversation open`) | 122 ms (`#root > *`, v0.6.0) | **194 ms median** (146, 194, 395 ms; full async `initPopup`) | Waits for `getSettings()` + `chrome.tabs.query()` completion; no blocking heavy imports |
| 632-raw v2 chat (3 pages, cold call) | 65.1 ms (warm, v0.7.2) | **89.8 ms** (cold first call; shown=294, `COMPLETE`) | Fast path, zero legacy calls |
| 973-raw v2 chat (7 pages, warm) | — | **25.8 ms** (shown=768, `COMPLETE`, 26 KB `.md`) | Fast path, placeholder handling + drop ledger enabled |
| 10,000-msg parse + markdown stream | — | **119.4 ms**, **+7.63 MB** heap delta | Streams `563 KB` `.md` with bounded memory |

## v0.9.0 Release Candidate Measurements (2026-12-30)

Measured on Node v24.11.0 / headless Chromium (Windows, production build `npm run build`, mocked local routes):

| Metric | v0.8.0 | v0.9.0 | Notes |
| --- | ---: | ---: | --- |
| Popup open → interactive (`No conversation open`) | 194 ms median (146, 194, 395) | **183 ms median** (120, 183, 218) | **CLS = 0**, zero flash of unstyled content |
| Mock ChatGPT page `DCL / load` (`document_idle`) | — | **17 ms / 48 ms** | Lazy adapters; zero heavy work on load |
| Pill mount wall (`#phero-floating-host`) | — | **136 ms** | Attached cleanly on AI sites; **`false`** on unrelated non-AI sites |
| 2,000-msg v2 capture + markdown stream | — | **111.5 ms**, **+7.90 MB** heap delta (`45.73 MB` peak) | Streams `229 KB` `.md` (`1` part) with bounded memory |

