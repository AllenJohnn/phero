# PHERO Design Research Summary

Consolidated from the December 2026 research notes (`RESEARCH-2026-12`, `RESEARCH-VERIFY-2026-12`, `RESEARCH-UI-2026-12`, `RESEARCH-QUALITY-2026-12`). Unverified live-platform details remain covered by manual QA (`MANUAL_QA.md`).

## 1. Provider Endpoints & Completeness Verification
- **ChatGPT dual endpoints**:
  - Paginated v2 (`GET /backend-api/conversations/{id}`) returns flat `messages[]` slices plus `page_info` (`has_previous_page`, `start_cursor`, or renamed/URL cursor variants) and **no `parent` links**.
  - Legacy tree (`GET /backend-api/conversation/{id}`) returns `{ mapping, current_node }` and may return `404` or `413` (`conversation_length_exceeds_limit`) on very long threads.
- **Key design decisions**:
  - `hasPreviousPage` is tri-state (`true` / explicit `false` / `undefined`). Missing flags never coerce to `false`.
  - Standard verification (fast path) trusts v2's explicit `has_previous_page === false`, `tail == current_node`, unique IDs, and page-size sum. `HEAD_IS_ROOT` and `CHAIN_INTEGRITY` are reported as `not_available` on v2 rather than implied.
  - Deep verify is optional, non-blocking (15 s cap), compares ordered message IDs, and never downgrades `COMPLETE` unless legacy contains messages v2 lacks.
  - Timestamp inversions (`create_time` decreasing `> 2 s` and `<= 60 s`) are warnings without claiming chain integrity; drops `> 60 s` fail `ORDER`.
  - Non-text shown turns render continuity placeholders (`[Image attached]`, `[Generated image]`, `[File attached: ...]`, `[Code output omitted: N lines]`, `[Canvas document]`, `[Reasoning summary]`, etc.) so `shownTurns == renderedInMarkdown == messageCount` everywhere.
  - Every `user`/`assistant` role count excludes hidden, tool-call (`recipient !== 'all'`), tool, system, and truly empty text turns, listing them separately.
  - API spine order is authoritative; DOM is a lower bound only and never pulls user turns ahead of assistant turns.

## 2. Claude, Gemini & Official Export Alternatives
- Claude uses multi-org `/api/organizations` + tree endpoint with DOM fallback. Gemini defaults to DOM (`infinite-scroller` / `conversation-turn`), with optional experimental `batchexecute` RPC (`hNvQHb`).
- Official memory imports summarize chats and async ZIP exports expire quickly, so PHERO complements them with instant, local, verbatim single-thread handoff.

## 3. MV3 Performance, Lazy Loading & Storage
- Statically bundled adapters bloat `content.js` and `background.js`; lazy ES module chunks (`dist/chunks/adapter-{chatgpt,claude,gemini}.js`) and a tiny `provider-meta.js` lookup keep both bundles small.
- `settings.js` must not import `markdown-renderer.js` (avoids pulling rendering code into popup/content).
- Multi-part `.md` files (`1.5 MB` default) stream in `<= 512 KB` IPC chunks through IndexedDB so 40 MB chats stay memory-light; session storage keeps only small tab-keyed metadata.
- All `MutationObserver` callbacks and intervals stop on completion, cancel, or orphan detection.

## 4. UI/UX, Accessibility & Theming
- Compact popup (`320 px` wide) follows a single flow: open → one summary card → pick destination → **Continue in X**, with secondary **Save as .md** and technical proof/raw counts inside collapsed **Details**.
- Shared semantic tokens (`src/ui/styles/tokens.css`) support `system`, `dark`, and `light` themes, `prefers-reduced-motion`, WCAG 2.2 AA contrast, and Shadow DOM isolation for the minimal on-page pill and destination banners.
- Inter variable font is bundled locally for the popup only (Latin WOFF2, zero CDN requests).

## 5. Testing & Drift Resilience
- Combine unit/component tests (Vitest), `fast-check` property invariants, Stryker mutation checks on core verifiers, Playwright MV3 E2E suites (including `axe-core`, keyboard, and win32 visual baselines), and `scripts/check-dead-code.js` (`npm run dead`).
- Selector cascades prefer semantic/data attributes over hashed classes; drift degrades loudly to download fallback rather than silent truncation.
