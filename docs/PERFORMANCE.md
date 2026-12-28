# PHERO Performance Measurements (v0.5.2 → v0.6.0)

**Date:** 2026-12-28  
**Environment:** Headless Chromium (Playwright), Windows, production build (`npm run build`), 100% mocked local routes (`MAP * ~NOTFOUND`).

## Bundle Sizes

| Artifact | v0.5.2 | v0.6.0 | Budget | Status |
| --- | ---: | ---: | ---: | --- |
| `dist/content.js` | 326,605 B | 326,943 B | 331,279 B | PASS (+338 B, 4.3 KB headroom) |
| `dist/background.js` | 236,941 B | 237,099 B | 260,000 B | PASS (+158 B) |
| `dist/assets/popup-*.js` | 351,649 B | 354,358 B | 420,000 B | PASS (+2,709 B) |
| `dist/assets/popup-*.css` | 23,500 B | 19,090 B | — | **-18.8%** (shared CSS tokens + primitives) |
| `dist/fonts/InterVariable-Latin.woff2` | — | 49,084 B | — | Popup-only static asset (not in `content.js`, no CDN) |

## Runtime Measurements (v0.6.0)

| Metric | Measured Value | Notes |
| --- | ---: | --- |
| Popup `DOMContentLoaded` | **59 ms** | `chrome-extension://<id>/src/ui/popup/index.html` |
| Popup open → rendered `<main>` | **147 ms** | `performance.getEntriesByType('paint')` returned `{}` in this instant headless navigation (UNVERIFIED exact FCP timestamp) |
| Page `DOMContentLoaded` / `load` (`document_idle`) | **36 ms / 89 ms** | Mock ChatGPT page with PHERO content script injected at `document_idle` |
| Pill mount (`#phero-floating-host` attached) | **173 ms** wall (~84 ms post-`load`) | Shadow DOM with compact shared `tokens.css` |
| 5,000-message mock capture time | **6,564 ms** | 50 paginated pages, `COMPLETE` verdict verified |
| 5,000-message heap delta | **+12.44 MB** | Budget `< 120 MB` (`chaos-and-perf.spec.js`) |
| 5,000-message long tasks (`> 50 ms`) | **0** (max `0 ms`) | Progress UI throttled to `<= 4 updates/s` (250 ms) |

## Responsiveness Changes
- **Progress throttling:** Both `Popup.jsx` and `FloatingPill.jsx` throttle non-urgent progress events to `<= 4 per second` (`250 ms`), while allowing stage-change/stop warnings immediately.
- **Memoization:** `CaptureProgressPanel` and `CaptureSummaryCard` are wrapped in `React.memo`.
- **Motion:** All UI transitions are `<= 180 ms` (`120 ms` fast / `180 ms` base) and collapse to `0.01 ms` under `@media (prefers-reduced-motion: reduce)` inside both the popup and Shadow DOM stylesheets.
- **Baseline note:** Exact v0.5.2 runtime timing numbers were not recorded before upgrading; v0.5.2 bundle sizes above are taken directly from the earlier `npm run check:size` output (`1c8da4e` → `e7fef67`).
