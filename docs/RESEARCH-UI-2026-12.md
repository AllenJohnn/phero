# PHERO UI/UX & Accessibility Research — December 2026

**Date:** 2026-12-28  
**Tooling:** Web search (`search_web`) + repository audit. Unverified live-platform specifics are marked **UNVERIFIED**.

## 1. Chrome Extension Popup UX & Sizing
- Browser action popups have a hard platform ceiling of ~**800×600 px** before native scrollbars appear; keeping popups compact (`320–360 px` wide) with a stable height prevents jarring reflow across idle/capturing/summary/error states.
- Clear single-primary-action hierarchy per state (one solid accent CTA; secondary actions outlined/ghost) reduces decision fatigue inside small popups.
- Sources: [StackOverflow / Chrome popup sizing](https://stackoverflow.com/questions/8983165/how-can-i-expand-the-popup-window-of-a-chrome-extension) (**UNVERIFIED** whether Chrome 2026 changed the 800×600 ceiling).

## 2. Content-Script Overlay / Pill Best Practices
- **Shadow DOM (`mode: 'open'`)** with `:host { all: initial; z-index: 2147483647; }` isolates injected UI from host-page CSS leakage while remaining inspectable by screen readers and axe-core.
- **Target size & positioning:** Meet WCAG 2.2 SC 2.5.8 (**>= 24×24 CSS px** minimum; aim for 32–40 px on primary buttons) and keep overlays draggable/collapsible above mobile composers so they never obscure send buttons.
- **Reduced motion:** Declare `@media (prefers-reduced-motion: reduce)` inside Shadow DOM stylesheets as well as the popup stylesheet, because outer document media rules do not reliably style shadow trees.
- Sources: [DEV Community — Shadow DOM overlays](https://dev.to), [Deque University — Reduced motion](https://dequeuniversity.com), [Google Developers — Accessibility & Shadow DOM](https://developer.chrome.com) (**UNVERIFIED** exact Chrome screen-reader traversal quirks across every assistive tech).

## 3. WCAG 2.2 AA for Extensions
- Text contrast **>= 4.5:1** (normal text) and **>= 3:1** (large text / UI boundaries & focus indicators) in **both** dark and light themes.
- Focus appearance: visible **2 px** high-contrast outline (`:focus-visible`) with offset on every interactive control; full keyboard path (`Tab`, `Enter`/`Space`, `Escape`, plus extension command `Alt+Shift+P`).
- Live regions: `aria-live="polite"` for capture progress and verdict changes so screen readers announce transitions without interrupting speech.
- Sources: [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/), [Deque University](https://dequeuniversity.com).

## 4. Dark / Light Theming with CSS Variables & `prefers-contrast`
- Define one semantic token sheet (colors, spacing, radii, typography, motion, elevation) via CSS custom properties, supporting `data-theme="dark" | "light"` plus a `"system"` default driven by `prefers-color-scheme`.
- Optical weight compensation: light text on dark surfaces blooms slightly; variable font weights (`font-weight` tokens) and `@media (prefers-contrast: more)` keep text crisp and legible without extra JS.
- Sources: [web.dev — prefers-contrast & theming](https://web.dev), [CSS-Tricks — Dark mode typography](https://css-tricks.com).

## 5. Variable-Font Bundling & Subsetting (Inter)
- Raw Inter variable fonts exceed 700 KB; subsetting to Latin (`U+0000-00FF` + common punctuation/symbols) in **WOFF2** brings the single variable file down to ~**30–50 KB**, covering weights `400–700` with zero CDN requests.
- Bundle Inter **only** for the popup (never inline in `dist/content.js`, preserving the tight `331 KB` budget). Content-script Shadow DOM falls back cleanly to system UI sans-serif.
- Sources: [Trevor Harmon — Font subsetting](https://thetrevorharmon.com), [rsms.me/inter](https://rsms.me/inter/). (**UNVERIFIED** exact byte size until generated/downloaded locally and checked against the 420 KB popup budget.)

## 6. Trust & Progress UI for Long-Running Tasks
- Lead summary cards with a plain-English verdict (`COMPLETE` / `PARTIAL` / `UNKNOWN`), followed by concise counts; disclose technical hashes and check-by-check diagnostics behind a collapsible **Details** section so labels match the JSON verification report.
- Show explicit stage names (`API`, `Legacy cross-check`, `DOM`), elapsed time, determinate progress when total is known (indeterminate bar otherwise), and keep **Finish now** / **Cancel** reachable at all times.
- Throttle progress UI updates (`<= 4 Hz`) so long captures never cause main-thread jank.

## Decisions Adopted for PHERO v0.6.0
| Area | Decision |
| --- | --- |
| Design tokens | Single semantic CSS token file (`src/ui/styles/tokens.css`) shared between popup and Shadow DOM pill/banners (`dark`, `light`, `system` default + `prefers-contrast: more`). |
| Font bundling | Bundle Latin-only Inter variable `.woff2` locally in popup only (no CDN, no content-script bloat). |
| Content-script budget | Keep `dist/content.js` **<= 331,279 B** by using compact shared token CSS inside Shadow DOM and keeping heavy UI/details in the popup. |
| Popup hierarchy | One primary CTA per state, verdict-first summary card, `Details` disclosure for hashes/checks, shared primitives (`Button`, `Card`, `Badge`, `ProgressBar`, `Disclosure`, `Toast`). |
| Motion & perf | Transitions `<= 180 ms`, disabled under `prefers-reduced-motion: reduce`; throttle progress updates to `<= 4/s` and memoize heavy panels. |
| Testing | Fix flaky unit test (10/10 green), block all non-local hosts in E2E (including SW/host-resolver), add axe-core audits across both themes + visual regression screenshots. |
