# PHERO Performance Measurements (v0.5.2 → v0.6.0)

**Date:** 2026-12-28  
**Environment:** Headless Chromium (Playwright), Windows, production build (`npm run build`), 100% mocked local routes (`MAP * ~NOTFOUND`).

## Bundle Sizes

| Artifact | v0.5.2 | v0.6.0 | Budget | Status |
| --- | ---: | ---: | ---: | --- |
| `dist/content.js` | 326,605 B | 326,951 B | 331,279 B | PASS (+346 B, 4.3 KB headroom) |
| `dist/background.js` | 236,941 B | 237,099 B | 260,000 B | PASS (+158 B) |
| `dist/assets/popup-*.js` | 351,649 B | 354,381 B | 420,000 B | PASS (+2,732 B) |
| `dist/assets/popup-*.css` | 23,500 B | 19,150 B | — | **-18.5%** (shared CSS tokens + primitives) |
| `dist/fonts/InterVariable-Latin.woff2` | — | 49,084 B | — | Popup-only static asset (not in `content.js`, no CDN) |

## Runtime Comparison: v0.5.2 (`e7fef67`) vs v0.6.0 (`main`)

Measured back-to-back in identical headless Chromium with 3 trials each (median reported, raw trials in parentheses; same `#root > *` popup-visible selector for both versions).

| Metric | v0.5.2 (`e7fef67`) | v0.6.0 (`main`) | Delta | Notes |
| --- | ---: | ---: | ---: | --- |
| Popup `DOMContentLoaded` | **44 ms** (47, 43, 44) | **45 ms** (48, 43, 45) | +1 ms | `chrome-extension://<id>/src/ui/popup/index.html` |
| Popup open → `#root > *` visible | **96 ms** (135, 92, 96) | **122 ms** (134, 93, 122) | +26 ms | Local Inter woff2 + `theme.js` (`performance.getEntriesByType('paint')` empty in headless nav) |
| Page `DCL` / `load` (`document_idle`) | **39 ms / 71 ms** | **41 ms / 74 ms** | +2 / +3 ms | Mock ChatGPT page (`MAP * ~NOTFOUND`) |
| Pill mount wall (`#phero-floating-host`) | **114 ms** (114, 90, 192) | **125 ms** (125, 105, 195) | +11 ms | Shadow DOM + shared `tokens.css` |
| Pill mount post-`load` | **43 ms** (43, 55, 41) | **51 ms** (51, 65, 48) | +8 ms | Includes initial `data-theme` resolution |
| 5,000-message mock capture time | — | **6,564 ms** | — | 50 paginated pages, `COMPLETE` verdict verified |
| 5,000-message heap delta | — | **+12.44 MB** | — | Budget `< 120 MB` (`chaos-and-perf.spec.js`) |
| 5,000-message long tasks (`> 50 ms`) | — | **0** (max `0 ms`) | — | Progress UI throttled to `<= 4 updates/s` (250 ms) |

## Responsiveness Changes
- **Progress throttling:** Both `Popup.jsx` and `FloatingPill.jsx` throttle non-urgent progress events to `<= 4 per second` (`250 ms`), while allowing stage-change/stop warnings immediately.
- **Memoization:** `CaptureProgressPanel` and `CaptureSummaryCard` are wrapped in `React.memo`.
- **Motion:** All UI transitions are `<= 180 ms` (`120 ms` fast / `180 ms` base) and collapse to `0.01 ms` under `@media (prefers-reduced-motion: reduce)` inside both the popup and Shadow DOM stylesheets.
- **Note:** The 5,000-message capture/heap/long-task benchmark was recorded on v0.6.0 only; popup open and pill mount were measured directly against detached checkout `e7fef67` (v0.5.2).
