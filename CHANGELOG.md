# Changelog

All notable changes to PHERO are documented in this file.

## [0.9.0] — 2026-12-30

### Release Candidate Polish
- **Reliability & Leak Fixes**:
  - Added global unhandled-rejection and error logging in the background service worker and content script, and cleaned up all startup timers, navigation listeners, and pill reset timers on unload/orphan/unmount.
  - Prevented concurrent handoff injections on the same page, cancelled stale banner auto-dismiss timers when a new banner replaces an older one, blocked double-clicks during handoff in the floating pill, kept IndexedDB and session expiry in sync during multi-chunk reads, and stopped truncated partial downloads when a later chunk fails.
  - Stripped stack traces and raw JSON from user-facing error messages so errors always stay short and actionable.
  - Added E2E coverage confirming 1-part, 2-part, and 10-part handoffs deliver cleanly in order without duplicates across ChatGPT, Claude, and Gemini, plus a zero-console-errors check across the popup, provider pages, and service worker.
- **UX & Copy Polish**:
  - Fixed singular/plural phrasing (`1 message`, `1 part`, `1 turn`, `1 record`), guarded size/token formatting against missing or `NaN` values, added one-glance handoff confirmation (`Sent N messages to <destination>`), and added an empty-state regression test covering all popup and pill surfaces.
- **Smaller Build & Cleaner Repository**:
  - Stopped Vite from copying `public/fonts` and `public/icons` into `dist/chunks/` (`55.6 KB` of duplicate assets removed from `dist/` and release zips) and consolidated duplicate abortable-sleep logic (0 duplicate ≥15-line blocks in `src/`). Lowered `adapter-chatgpt.js` budget accordingly.
  - Removed test-only `src/adapters/registry.js` and its allowlist entry — `88/88` `src/` files are now shipped-reachable with zero dead exports.
  - Added `docs/README.md`, `minimum_chrome_version: "116"`, full `package.json` metadata (13 concise scripts, `engines.node >=24.0.0` matching `.nvmrc`), hardened `.gitignore`, `phero-v<version>.zip` release naming, version-sync test, and updated CI to run `dead` checks and upload release zips.

## [0.8.1] — 2026-12-30

### Fixed
- **Duplicate File Attach in Gemini (`src/shared/file-attach.js`, `src/adapters/gemini/config.js`, `src/content/injection-coordinator.js`)**:
  - Previously, when Gemini accepted files on `<input type="file">` but rendered truncated chips late (outside `verifyTimeoutMs`), `attachMarkdownFiles()` fell through to `paste` and `drop` with the same files, attaching `(1)` duplicates, while `markAttached()` only ran after chip confirmation.
  - Once any method dispatches without throwing, PHERO now never re-dispatches the same files via another method in the same call, extends the default wait to `12 s`, marks filenames in the session set at dispatch time (resetting on new `handoffId` or when previously confirmed chips are removed), and returns `{ attached: 'unverified', method, filenames }` with a soft warning banner (`"Files were sent to <destination> — check they appear, then press send"`) instead of downloading.
  - Added nested chip deduplication, count-increase sufficiency, case-insensitive/12-char-prefix/`part-NN-of-MM` matching, and Gemini selectors `uploader-file-preview`, `.file-preview`, and `[aria-label*=".md"]`.
  - Guarded `InjectionCoordinator` with a per-page `handoffId` Set so `attachMarkdownFiles` runs at most once per handoff per page and never triggers download fallback when a timeout fires after dispatch.
- **ChatGPT Logo (`src/ui/icons/index.jsx`, `PopupIdleSections.jsx`, `FloatingPill.jsx`)**:
  - Replaced the placeholder blob SVG with the inline CC0 OpenAI blossom path (`viewBox="0 0 24 24"`, `fill="currentColor"`, `#10A37F` at call sites). No new dependency.
- **Pre-2015 Timestamp Guard (`src/shared/date-utils.js`)**:
  - Rejected normalized timestamps earlier than `2015-01-01` (closing the `1970-01-21` placeholder bug class) across `normalizeTimestampToMs()` and `formatShortDate()`.

### Added
- **Lean `.md` / `.zip` Import (`src/core/context/import-parser.js`, `src/ui/popup/ImportPanel.jsx`)**:
  - Restored Import behind a single button in **Settings** (`Import .md / .zip`), lazy-loaded into its own `ImportPanel-*.js` chunk (~11.1 kB). Supports file picker and drag-and-drop; rejects `.json` and empty files; reuses `markdown-renderer.js` format constants; falls back to a single context block for non-PHERO markdown.
  - Includes a dependency-free ZIP reader (stored + `DecompressionStream('deflate-raw')`) sorted by part `NN`, ignoring non-`.md` entries, and guarding against path traversal, > 200 entries, and > 50 MB uncompressed data.
  - Reuses `launchPreparedHandoffViaBg` (shared with `executeHandoff`) to continue in any destination provider.
- **Date-Range Tag (`date-utils.js`, `CaptureSummaryCard.jsx`, `markdown-renderer.js`, `prompt-builder.js`, `ImportPanel.jsx`)**:
  - Displays a compact muted pill (`"12 Mar 2026 → 30 Dec 2026"`, or a single date for same-day chats) using min/max valid message timestamps across mixed ordering/epochs, emits `date_range: 2026-03-12 → 2026-12-30` in markdown front matter, and adds `"Conversation spans 12 Mar 2026 → 30 Dec 2026."` to continuation prompts.

## [0.8.0] — 2026-12-30

### Changed ("Lean Release")
- **Dead Code Removal & Gate (`scripts/check-dead-code.js`)**: Deleted unreachable modules (`src/adapters/chatgpt/api-validator.js`, `src/core/context/destination-limits.js`, `src/core/drift/selector-health.js`, `tests/adapters/chatgpt-api-validator.test.js`), merged selector health into `src/shared/selector-health.js`, removed/unexported ~49 unused exports, and added zero-dependency `npm run dead` (wired into `check:all`).
- **Streamlined Popup & Options UI (`Popup.jsx`, `CaptureSummaryCard.jsx`, `OptionsPanel.jsx`)**:
  - Focused the popup on four states (`idle`, `capturing`, `result`, `error` with `Copy details`) and one compact summary card: title, date, status verdict + one sentence, single metrics line (`N messages · M files · ~Xk tokens · size (P parts)`), segmented `Attach .md` / `Paste` control, primary `Continue in <destination>`, secondary `Save as .md`, and collapsed `Details` (verification level, raw/internal counts, Deep verify, `Copy verification report`, per-check list with `ORDER` shown only in Details when drop > 10 s or failed).
  - Removed `ImportPanel.jsx`, `PopupDiagnosticsBar.jsx`, `conversation-io.js`, `recent-captures.js`, Quick Start onboarding, 4-box count grid, `"What gets sent"` box, `"Exclude oldest messages"` on main card, and `ORDER` warning banner.
  - Pruned `OptionsPanel.jsx` (now lazy-loaded via `React.lazy`) to theme, default destination, default delivery mode, strict verification, deep verify after capture, large-chat trimming, diagnostics (`Selector health` + `Copy full test report`), and reset.
- **Minimal Floating Pill (`FloatingPill.jsx`)**: Deleted `QuickSwitcher.jsx` and stripped duplicate capture/handoff/drag/collapse logic so the pill (`188` lines, down from `547 + 55`) delegates directly to `content/index.js`'s shared `executeHandoff`.
- **Bundle & Big-File Diet**: Decoupled `settings.js` from `markdown-renderer.js`, extracted `computePartLayout()`, `recordStop()`, and `pushCheck()`. Cut `dist/assets/popup-*.js` **378,150 B → 195,622 B (-48.3%)**, `dist/content.js` **224,150 B → 216,368 B (-3.5%)**, and `dist/background.js` **87,518 B → 86,190 B (-1.5%)**.
- **Deep Verify ID Diff (`api-client.js`)**: Compares message IDs between v2 and legacy mapping (`"Deep check: all N messages match"` or `"n only in v2, m only in legacy"`), explaining extra internal steps shown by v2 and never downgrading `COMPLETE` unless legacy contains IDs missing from v2.
- **Repo Hygiene & Stricter ESLint**: Removed `AGY_LOG.md`, `docs/archive/`, merged four `docs/RESEARCH-*.md` files into `docs/RESEARCH.md`, moved utility scripts into `tools/`, shortened `README.md` and `docs/ARCHITECTURE.md`, and enforced strict `no-unused-vars`, `no-console` (warn/error allowed), and `no-empty` in `eslint.config.js`.
- **Locked Bundle Budgets (`scripts/check-bundle-size.js`)**: Lowered ceilings to v0.8.0 actual + 5% across `content.js`, `background.js`, `popup-*.js`, and all three lazy adapter chunks (`adapter-chatgpt.js`, `adapter-claude.js`, `adapter-gemini.js`). See `docs/PERFORMANCE.md` for measurements.

## [0.7.4] — 2026-12-30

### Fixed
- **Summary Card Date (`1970-01-21`) (`date-utils.js`, `message-router.js`, `CaptureSummaryCard.jsx`, `markdown-renderer.js`, `conversation-io.js`, `ImportPanel.jsx`)**:
  - Added shared `normalizeTimestampToMs()` and `formatShortDate()` helpers (`< 1e11` treated as seconds and multiplied by `1000`) and used them everywhere dates are formatted. `CaptureSummaryCard` now shows the newest message's normalized `create_time` date.
- **`ORDER` Warning Wording (`completeness.js`, `error-helper.js`)**:
  - Removed misleading `"message chain is intact"` claims; warning now reads `"Some replies have timestamps a few seconds out of order (max N s). Message order from ChatGPT is unchanged; this is usually overlapping reasoning/tool steps."` using the real max drop across report `detail`, `warnings[]`, and card copy.
- **Progress vs. Completion Record Counts (`CaptureProgressPanel.jsx`, `FloatingPill.jsx`, `CaptureSummaryCard.jsx`, `api-client.js`, `error-helper.js`)**:
  - While fetching via API/legacy, progress now displays `"Reading chat: N records fetched"` (`Records fetched` / `records fetched` on the finish-early button) instead of labeling raw records as messages.
  - At completion, `CaptureSummaryCard` shows `"N conversation turns (M internal records not sent)"` alongside the role breakdown, and diagnostics include `totalRaw` separately from `messageCount`.

## [0.7.3] — 2026-12-30

### Fixed
- **Dropped Non-Text & Empty Shown Turns (`api-parsers.js`, `markdown-renderer.js`)**:
  - Previously, `normalizeChatGPTMessage()` returned `null` whenever `extractChatGPTMessageBlocks()` produced zero blocks — silently dropping user-visible turns (`thoughts`, `reasoning_recap`, `canvas`/document, empty `code`/`execution_output`, `tether_browsing_display`, unnamed `metadata.attachments`, and unknown non-text `content_type`s) and misclassifying `audio_asset_pointer` as an image because `part.asset_pointer` matched first. Meanwhile `computeRoleCounts()` still counted them in `shownTurns`.
  - Now renders continuity placeholders while preserving any accompanying text: `[Image attached]`, `[Generated image]` (with DALL-E prompt when present), `[File attached: <filename>]` / `[File attached]`, `[Code output omitted: N lines]` / `[Code output omitted]`, `[Canvas document: <title>]` / `[Canvas document]`, `[Reasoning summary: ...]`, `[Audio attached]`, `[Video attached]`, `[Web browsing output]`, and `[Non-text content: <content_type>]`. Hidden, tool, tool-call, and system turns remain excluded as before.
  - Truly empty text-only turns (`content_type: 'text'` with empty parts and no attachments/metadata) are skipped as not user-visible and counted separately under `empty` ("not shown").
- **Unified `shownTurns` / `renderedInMarkdown` / `messageCount` (`api-parsers.js`, `verification-report.js`, `background/index.js`, `markdown-renderer.js`, `CaptureSummaryCard.jsx`, `error-helper.js`)**:
  - Reconciles `roleCounts` against the actual rendered turns so `shownTurns`, `visibleTurns`, `messageCount`, `visibleMessages`, `shownMessages`, `renderedInMarkdown`, top-level `messageCount` (including `background/index.js` saved tab report, diagnostics, and **Copy full test report**), and markdown front matter all agree on one number, with `empty` listed alongside `tool-call`, `tool`, `hidden`, and `system` as "not shown".
- **ChatGPT v2 Parent-Link Check Copy (`completeness.js`, `api-client.js`, `CaptureSummaryCard.jsx`, `error-helper.js`, `docs/LIMITATIONS.md`)**:
  - ChatGPT's v2 endpoint never returns parent links; `HEAD_IS_ROOT` and `CHAIN_INTEGRITY` are now reported as `not_available` (`"not available from this endpoint"`) instead of `"unknown/lacks parent_id"`, and `docs/LIMITATIONS.md` explicitly documents the four Standard verification signals (`has_previous_page === false`, `tail == current_node`, unique IDs, and page-size sum).

### Added
- **Privacy-Safe Drop Ledger (`api-parsers.js`, `verification-report.js`, `api-client.js`, `api-legacy.js`, `error-helper.js`)**:
  - Reports `dropLedger` (`totalDropped`, `byReason`, `byContentType`) and distinct sorted `contentTypesSeen` (names and integer counts only — never message content) in both `verificationReport` and **Copy full test report**.
- **Regression & E2E Coverage (`tests/fixtures/chatgpt-v2-multimodal-loss.json`, `tests/adapters/chatgpt-v073-content-loss.test.js`, `tests/adapters/chatgpt-drop-ledger.test.js`, `tests/e2e/v073-content-loss.spec.js`)**:
  - Verifies placeholder ordering, zero silent drops, drop-ledger privacy, unified counts across all surfaces, v2 `not_available` parent-link checks, and full extension `.md` export.

## [0.7.2] — 2026-12-29

### Fixed
- **Capture Hang & Slow Post-API Blocking (`api-client.js`, `extractor.js`, `content/index.js`)**:
  - Added the **Fast Path** (default) for ChatGPT v2 captures: when `has_previous_page === false`, tail matches `current_node`, IDs are unique and equal the sum of page sizes, and no hard check fails, finishes immediately as `COMPLETE` (`Standard — confirmed by ChatGPT pagination`) with zero legacy fetch and zero DOM scrolling.
  - Hardened `extractor.js` so DOM fallback never runs on a finished API capture (`COMPLETE`, `UNKNOWN`, `LEGACY_MISMATCH`, `STAGE_TIMEOUT:*`, or `hasExplicitEnd === true`), and defaulted `skipLegacyFallback` to `true`.
  - Added hard time budgets and watchdog: API phase max `60 s` (`STAGE_TIMEOUT:api`), optional legacy cross-check max `15 s` (`STAGE_TIMEOUT:legacy_cross_check`), whole capture watchdog max `3 min` (`STAGE_TIMEOUT:<stage>`), keeping already captured messages on timeout.
- **Role-Grouped Message Order & Mixed Timestamp Scales (`extractor.js`, `api-parsers.js`, `capture.js`, `completeness.js`)**:
  - Fixed root cause in `mergeApiAndDomMessages()` (`src/adapters/chatgpt/extractor.js`), which previously iterated `domMessages` before `apiMessages` (pulling DOM-matched user turns ahead of API assistant turns). API order is now strictly preserved as the authoritative spine; only DOM-only turns preceding the first shared API ID are prepended.
  - Added post-merge `isSubsequenceInOrder()` guard failing to `PARTIAL` / `ORDER_BROKEN` if order ever deviates from source order.
  - Normalized all timestamps (including DOM `Date.now()`) to seconds at parse time; `ORDER` now hard-fails to `PARTIAL` when `create_time` decreases by `> 60 s` while keeping small regeneration anomalies (`<= 10 s`) as warnings.
- **Non-Null Live Test Report (`content/index.js`, `message-router.js`, `error-helper.js`, `CaptureProgressPanel.jsx`, `Popup.jsx`)**:
  - Maintained `liveReportSnapshot` throughout capture, timeouts, and errors so **Copy full test report** is never null and always includes `stage`, `elapsedMs`, `pageLog`, last 50 `trace` entries, and key-name-only `v2PayloadKeys`.
- **Unified "Shown in Chat" Counts (`role-counts.js`, `verifier-client.js`, `api-parsers.js`, `markdown-renderer.js`, `CaptureSummaryCard.jsx`)**:
  - Preserved `msg.recipient` through `stripMessageForIpc()`, split `toolCalls` (`isToolCallAssistantMessage`) from `tool` (`role === 'tool'`), excluded tool-call assistant turns from `shownTurns` and markdown by default, and aligned card, report, markdown front matter, and `messageCount` (`Shown: N (U user, A assistant); not shown: tool-call T1, tool T2, hidden H, system S; total raw R`).

### Added
- **Optional Non-Blocking Deep Verify (`api-client.js`, `api-legacy.js`, `adapters/chatgpt/index.js`, `settings.js`, `OptionsPanel.jsx`, `CaptureSummaryCard.jsx`, `Popup.jsx`)**:
  - Added **Deep verify** button (with progress + Cancel) and Options toggle **Deep verify after capture** (default OFF). Runs legacy cross-check in the background with a 15 s cap, compares ordered IDs of shown turns with hash-prefix diffs (`onlyInV2`, `onlyInLegacy`), ignores pure classification differences, and never modifies delivered content.

## [0.7.1] — 2026-12-29

### Fixed
- **ChatGPT v2 `HEAD_UNKNOWN` / `CHAIN_UNKNOWN` Verification Deadlock (`api-client.js`, `api-legacy.js`, `api-parsers.js`, `verification-report.js`)**:
  - Previously, the legacy mapping cross-check ran only when `completeness === 'COMPLETE'`, so v2 paginated payloads lacking parent links stayed deadlocked at `UNKNOWN` (`HEAD_UNKNOWN` / `CHAIN_UNKNOWN`).
  - Now runs the legacy cross-check on `HEAD_UNKNOWN` / `CHAIN_UNKNOWN` (and on demand via `forceCrossCheck: true`), upgrading to `COMPLETE` only when the legacy mapping reaches a root, tail matches `current_node`, and the full ordered visible message SHA-256 hash list matches identically.
  - Emits `LEGACY_CROSS_CHECK` in every verification report (`pass`, `unknown` with reason such as `HTTP_404` / `HTTP_413_LENGTH_EXCEEDED`, or `fail` `LEGACY_MISMATCH`) plus key-name-only `v2PayloadKeys` (`oldestMessageKeys`, `newestMessageKeys`, `pageInfoKeys`).
  - Maps alternative parent link field names (`parent`, `parent_id`, `parentId`, `previous_node`, `prev_node_id`, `parent_message_id`, `parent_message_uuid`) in `api-parsers.js`.
- **Virtualized `COUNT_CONSISTENCY` (`completeness.js`)**: Reports `pass` with `info: true` (instead of `unknown`) when captured visible turns exceed currently mounted DOM turns.
- **Unified Counts Across Surfaces (`verification-report.js`, `markdown-renderer.js`, `api-client.js`, `CaptureSummaryCard.jsx`)**: Aligns `visibleTurns`, `user`, `assistant`, `hidden`, `tool`, `system`, `totalRaw`, `messageCount`, and `methodRanges.count`, moving `renderedInMarkdown` exclusively into Details.

### Added
- **Plain-English `UNKNOWN` Copy & On-Demand `Run full check` (`error-helper.js`, `CaptureSummaryCard.jsx`, `Popup.jsx`, `content/index.js`, `message-router.js`)**: Displays `"Could not confirm the oldest message is the start of the chat."` for `HEAD_UNKNOWN` and offers a **Run full check** button triggering `forceCrossCheck: true`.

## [0.7.0] — 2026-12-29

### Added
- **Testing Depth (Part A)**:
  - Unit tests closing all `<70%` line-coverage gaps in `src/adapters`, `src/core`, `src/background`, and `src/shared` (`tests/core/verifier-client.test.js`, `tests/background/index.test.js`, expanded `gemini-capture.test.js`), plus `lines: 79` coverage threshold gate in `vitest.config.js`.
  - Property-based invariants (`tests/fuzz/properties.test.js`, `fast-check`) covering markdown render/split, completeness verdicts, legacy mapping/branch walks, and the 30-minute handoff TTL hard cap.
  - StrykerJS mutation testing config (`stryker.config.json`, `vitest.stryker.config.js`) with `tests/core/role-counts.test.js` (`57.69% → 97.69%`) and `tests/adapters/api-pagination.test.js` (`62.18% → 78.24%`).
  - 10,000-message soak/chaos Playwright E2E suite (`tests/e2e/soak-chaos.spec.js`), full `input → paste → drop → download` drift fallback ladder verification (`tests/drift/selector-drift.test.js`), and idle observer cleanup E2E (`tests/e2e/idle-cleanup.spec.js`).
- **Security, CI & Evaluation Docs (Parts C, D, E)**:
  - Code-verified `docs/THREAT-MODEL.md`, `tests/shared/security-privacy.test.js`, `npm run audit:prod` (`0` prod vulnerabilities), `npm run check:all`, and `.nvmrc`.
  - Upgraded `.github/workflows/ci.yml` with `xvfb-run` E2E, failure trace/screenshot uploads, and a separate Linux visual-baseline artifact job (no auto-commit); added CI badge and **How to Verify** to `README.md` and expanded `CONTRIBUTING.md`.
  - Added offline continuation-quality evaluation harness (`scripts/eval-continuation.mjs`), `docs/RESEARCH-QUALITY-2026-12.md`, `docs/LITERATURE-REVIEW.md`, and refreshed `docs/ARCHITECTURE.md` and `docs/EVALUATION.md`.

### Changed
- **Performance & Bundle Headroom (Part B)**:
  - Lazy-loaded per-host adapter ES module chunks (`dist/chunks/adapter-{chatgpt,claude,gemini}.js`) via `src/content/content-adapters.js`, cutting `dist/content.js` from **327,475 B** to **219,430 B** (**-33.0%**, **111.8 KB headroom** under the 331,279 B budget).
  - Reused shared `TextEncoder` and SHA-256 scratch buffer (`api-helpers.js`, `verification-report.js`, `markdown-renderer.js`).
  - Raised chunked handoff size to `512 KB` (guarded `<= 1 MB` IPC) and batched `appendPartChunk` into one IndexedDB `readwrite` transaction (`12 MB` write `168.6 → 274.1 MB/s`, read `270.6 → 493.6 MB/s`; `50 MB` write `216.5 → 279.3 MB/s`, read `359.4 → 563.2 MB/s`).
  - Added 100 ms short chip polling and `1.5 s` fallback timeouts in `src/shared/file-attach.js` (keeping the `6 s` primary ceiling for late chips), cutting worst-case no-chip latency from **18.0 s** to **9.0 s / 7.5 s**.

### Fixed
- **Security Hardening (Part C2)**: Redacted `Bearer`, `cookie:`/`set-cookie:`/`authorization:`, JWT, and `sk-...` values in `Logger.error()`, `sanitizeMeta()`, and `trace-store.js`, and backslash-escaped bare `---` / `=== ... ===` delimiter lines inside untrusted message text in `markdown-renderer.js`.

## [0.6.0] — 2026-12-28

### Added
- **Shared Design Tokens, Theming & Bundled Typography (`tokens.css`, `theme.js`, `public/fonts/InterVariable-Latin.woff2`)**:
  - Single-source CSS custom properties for color, spacing, radii, typography, motion (`120 ms` / `180 ms`), and elevation shared by the popup and Shadow DOM pill/banners.
  - Added **Theme** selector in Settings (`System` default / `Dark` / `Light`) persisted via `schemaVersion: 3` migration, with `prefers-contrast: more` and `prefers-reduced-motion: reduce` support.
  - Bundled Latin-only variable Inter woff2 (`49,084 B`, OFL) locally inside `dist/fonts/` for the popup (zero CDN, zero network requests, not included in `content.js`).
- **Shared UI Primitives (`src/ui/components/primitives.jsx`)**: Extracted `Button`, `Card`, `Badge`, `ProgressBar`, `Disclosure`, and `Toast` backed by design tokens.
- **Accessibility & Visual Regression Suite (`tests/e2e/a11y-and-layout.spec.js`)**:
  - Added `@axe-core/playwright` (`wcag2a`, `wcag2aa`, explicit `color-contrast` check) across popup states (`idle`, `settings`, `capturing`, `complete`, `partial`, `error`) in dark and light themes, plus floating pill checks at `768 px` and `1280 px` and overlap checks at `360 / 768 / 1280 px`.
  - Verified keyboard `Tab` focus and `Escape` dismissal; added committed Playwright screenshot baselines (`maxDiffPixelRatio: 0.04`) under `tests/e2e/a11y-and-layout.spec.js-snapshots/`.
- **Research & Performance Docs**: Added `docs/RESEARCH-UI-2026-12.md` and `docs/PERFORMANCE.md` (popup load, `document_idle` pill mount, 5,000-message heap delta & long-task measurements, and bundle sizes).

### Changed
- **Popup Information Hierarchy & Polish**: Clear single primary action per state, verdict-first `CaptureSummaryCard` (`COMPLETE` / `PARTIAL` / `UNKNOWN`) with hashes/checks inside a `Details` disclosure, determinate/indeterminate `ProgressBar` with stage labels (`legacy_cross_check`), sanitized error display without raw stack traces, empty/first-run states, stable `min-h-[340px]` popup height, and `aria-live="polite"` status announcer.
- **Shadow DOM Isolation & Size Discipline**: Migrated `FloatingPill`, `QuickSwitcher`, and destination banners (`injection-coordinator.js`) to compact shared `tokens.css?inline` classes synced to `data-theme`. Popup CSS shrank **-18.8%** (`23.5 kB` → `19.15 kB`); `dist/content.js` remained under budget (`326,943 B` / `331,279 B` max).
- **Progress Throttling & Memoization**: Throttled non-urgent capture progress updates to `<= 4/s` (`250 ms`) in both `Popup.jsx` and `FloatingPill.jsx`, and wrapped `CaptureProgressPanel` and `CaptureSummaryCard` in `React.memo`.

### Fixed
- **Dark-Mode Link Contrast & Definition List Semantics**: Updated `Show tips again` (`OptionsPanel.jsx`) and `Re-check` (`PopupDiagnosticsBar.jsx`) to `var(--phero-focus-ring)` for `>= 4.5:1` contrast in both themes, and moved visible breakdown text inside `<dd>` in `CaptureSummaryCard.jsx` to satisfy axe `definition-list`.
- **Flaky Test & Unhandled Observer Hygiene**: Stopped leaked first-turn `MutationObserver` and 15 s timer in `diagnostics-bridge.js` (with document guard and lifecycle cleanup in `content/index.js` and `content-lifecycle.test.js`), and stubbed JSDOM `scrollTo`/`scrollBy`/`scrollIntoView`/`matchMedia` in `tests/setup.js`. Verified **10/10** consecutive `npm test` runs green with zero scroll/document warnings.
- **E2E Non-Local Host Isolation**: Tightened `tests/e2e/extension-harness.js` with `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1`, initiator logging, and a Playwright test confirming unrouted non-local hosts are blocked in both pages and the extension service worker.

## [0.5.2] — 2026-12-28

### Fixed
- **False-`COMPLETE` Verification Loophole (`api-pagination.js`, `api-parsers.js`, `verifier-client.js`, `completeness.js`)**:
  - Made `hasPreviousPage` tri-state (`true` / explicit boolean `false` / `undefined` = unknown). Never coerces missing flags or absent cursors to `false`; returns `reason` on empty/malformed/missing-flag payloads.
  - Preserved missing `parent` metadata through `parseFlatMessagesPayload` and `stripMessageForIpc` instead of coercing to `null`.
  - Required explicit boolean `false` for `PAGINATION_END`; positive root evidence (`null`, `client-created-root`, or `knownRootNodeIds`) for `HEAD_IS_ROOT`; non-vacuous parent links for `CHAIN_INTEGRITY`; and at least one strong head proof + `TAIL_IS_CURRENT` + `CHAIN_INTEGRITY` for `COMPLETE`.
  - Standardized DOM overflow failure reason code to `DOM_HAS_MORE` while keeping virtualized lower-bound DOM counts non-fatal.
- **Count Labels & Role Breakdown (`role-counts.js`, `CaptureSummaryCard.jsx`, `verification-report.js`, `markdown-renderer.js`)**: Defined `Messages` strictly as visible `user` + `assistant` turns (excluding hidden, tool, tool-recipient assistant, and system messages); surfaced hidden, tool, and system counts separately across the summary card, verification report, and `.md` YAML front matter (`visible:`).
- **Claude Branch Parity (`src/adapters/claude/network-capture.js`, `extractor.js`)**: Forwarded `branch: 'active'` and `alternateVersionsCount` so regenerated/edited alternates display `"Active branch only (n alternate answers skipped)"`; added out-of-order regenerated branch fixture and unit test confirming parent-walk reconstruction.
- **Sliding Handoff Expiry (`session.js`, `handoff-idb.js`, `handoff-manager.js`)**: Extended the 5-minute TTL on both session metadata and IndexedDB manifest/part records whenever `getPendingHandoff` or a chunk read occurs, enforcing a 30-minute hard cap from creation with automatic purge.
- **File Attach Safety (`src/shared/file-attach.js`)**: Added per-page-session duplicate-attach prevention (`WeakMap`), raised default `MutationObserver` chip wait to `6s` (configurable), and added a single baseline re-check after dispatching file input `change` before falling back to paste/drop.
- **Markdown Multi-Part Packing (`markdown-renderer.js`)**: Fixed range-packing refinement loop discarding updated `nextRanges` when part count stayed unchanged.

### Added
- **Strict Legacy Cross-Check (`api-legacy.js`, `api-client.js`, `OptionsPanel.jsx`, `settings.js`)**: Added **Strict verification** setting (default ON). After a ChatGPT API v2 capture would be `COMPLETE`, fetches `GET /backend-api/conversation/{id}` once, walks `current_node` to root without duplicating payloads, and compares visible count and first/last id hashes. Mismatches yield `PARTIAL` (`LEGACY_MISMATCH`); longer legacy responses merge and re-verify; `404`/`413` (`conversation_length_exceeds_limit`) are recorded as `"not cross-checked"` without failing strongly proven captures.
- **Research Note (`docs/RESEARCH-VERIFY-2026-12.md`)**: Documented ChatGPT endpoint transition, pagination pitfalls, `413` handling, large-response sizes, and exporter verification practices with explicit `UNVERIFIED` markers.

### Security & Testing
- **Playwright E2E Request Hygiene (`tests/e2e/extension-harness.js`)**: Installed a default abort-all `context.route('**/*')` handler in `launchExtensionContext()` with safe origin+path warning logs so tests never contact real provider hosts.
- **Dependencies**: Upgraded `vitest` and `@vitest/coverage-v8` from `3.2.7` to `4.1.12` (eliminating `vitest`, `@vitest/mocker`, and `tinypool` advisories without `--force`) and ran non-force `npm audit fix` to patch `semver`. Reduced `npm audit` findings from 16 (2 critical, 2 high, 12 moderate) to 2 high dev-only (`parse5`/`jsdom`, requiring breaking `jsdom@29.1.1`); production runtime audit reports `0 vulnerabilities`.

## [0.5.1] — 2026-12-27

### Fixed
- **ORDER Check & Parent-Chain Ordering (`completeness.js`)**: Ordered messages by parent chain from `current_node` before verification; excluded system, tool, hidden (`is_visually_hidden_from_conversation`), and null/0/missing `create_time` entries; tolerated `<= 2s` decreases. Out-of-order timestamps alone now produce `COMPLETE` with an `ORDER` warning entry (`"Some timestamps are out of order, but the message chain is intact"`), while technical field names, indices, roles, and SHA-256 ID-hash prefixes live in the report.
- **Top-of-Chat Hang & Seeded DOM Fallback**: Preferred `data-message-id` over `data-turn-id` for API UUID alignment; added FNV-1a `role + text hash + order` overlap fallback; shortened seeded quiet-top wait to `15s` (`60s` pure DOM only) with a `3 min` hard ceiling (`DOM_NO_PROGRESS`); surfaced live countdown (`"Reached the top. Confirming nothing older loads (12s left)"`), API stop reason in pill label, `API_DOM_BOUNDARY` verification check, and **"Finish now with what I have (n messages)"** (`USER_FINISHED_EARLY`).
- **False `COMPLETE` on Partial API Merge**: Fixed `extractor.js` checking overlap against the already-seeded `captureResult.conversation.messages` instead of raw DOM overlap proof (`captureResult.overlapProven`).
- **Diagnostics, Shared Trace Store & Selector Health**: Unified `CHATGPT_CONFIG`, `CLAUDE_CONFIG`, and `GEMINI_CONFIG` as single source of truth across selectors, injectors, and health checks; added single-writer `src/background/trace-store.js` in `chrome.storage.session` (`PHERO_TRACE_LOG`, `PHERO_GET_TRACE`, `PHERO_SAVE_TAB_REPORT`, `PHERO_GET_TAB_REPORT`); treated `fileInput` as optional when `attachButton` matches; returned `{ status: 'ok' | 'degraded' | 'broken' }` (`broken` only after 5s settle); re-ran health on first turn mount and at report time; returned `"no capture in this tab yet"` instead of `null`.

### Changed
- **Minimal Permissions**: Removed `"tabs"` permission from `manifest.json` (explicit `host_permissions` cover `url`/`title` on matching provider tabs). Updated `PRIVACY.md` and `store/PERMISSIONS.md`.
- **Content Script Timing**: Switched `run_at` from `"document_start"` to `"document_idle"` (`docs/TESTING.md`).
- **Large-Payload Guard & SW Restart Resilience**: Enforced `1 MB` UTF-8 per-message chunk cap in `handoff-transport.js` with a 20 MB round-trip test and an MV3 service worker restart chaos test.
- **Maintainability Splits**: Split `api-client.js` (`api-helpers.js`, `api-legacy.js`), `Popup.jsx` (`PopupHeader.jsx`, `PopupDiagnosticsBar.jsx`, `PopupIdleSections.jsx`), and `content/index.js` (`diagnostics-bridge.js`, `message-router.js`).
- **Continuation Prompt & Front Matter**: Sharpened Claude/Gemini short prompts and compact YAML front matter (`resume: last_assistant`, `code: verbatim`) with inline snapshot tests.
- **Repo Hygiene & Policy Honesty**: Archived `plan.md` and `PROGRESS.md` to `docs/archive/`, removed `clean-comments.cjs`, added `docs/RESEARCH-2026-12.md`, and updated `docs/LIMITATIONS.md` and `store/LISTING.md` with honest ToS/private-endpoint disclosures and official import/export alternatives.

## [0.5.0] — 2026-12-19

### Added
- **Bundle Architecture & Per-Bundle Budgets**: Moved completeness verification, SHA-256 report generation, provider verifiers, markdown rendering, and handoff launch planning into the background service worker via thin IPC bridges (`src/core/capture/verifier-client.js`, `src/content/handoff-bg-client.js`). Cut `dist/content.js` from `+15.94%` to `+8.09%` (`311 KB`, under new `+10%` budget); added per-bundle budgets in `scripts/check-bundle-size.js`.
- **Draggable & Collapsible Floating Pill**: Saved per-provider position and collapsed state in `chrome.storage.local`, clamped to viewport bounds, shifted higher on narrow screens (`<= 480px`), verified zero overlap at `360px`, `768px`, and `1280px`.
- **Max-Chars Preview & Exclude Oldest N**: Added live part-count preview numeric control in `OptionsPanel.jsx` and **Exclude oldest N messages** trim control in `CaptureSummaryCard.jsx`.
- **Drift Resilience & Migrations**: Single ordered selector/API config per provider (`src/adapters/<provider>/config.js`), non-network background selector health check (`src/core/drift/selector-health.js`), `SELECTOR_MISSING:<name>` codes & download fallback banner, `missingFields[]` schema-guard diagnostics (5 drift fixtures + Claude guard), and `schemaVersion: 2` migrations (`src/core/storage/migrations.js`) for v0.2/v0.3 records.
- **Verification, Fuzz, Chaos & A11y**: Added Claude/Gemini Playwright mock E2E (`claude-gemini-capture.spec.js`), `@axe-core/playwright` WCAG 2A/2AA audits (`a11y-and-layout.spec.js`), CSP/zero-remote-code test (`csp-and-remote-code.test.js`), `@vitest/coverage-v8` (`npm run coverage`), 500-case `fast-check` markdown fuzz + 5 MB single-message round-trip (`markdown-fuzz.test.js`), 200 MB streaming import fuzz (`import-fuzz.test.js`), 200-run capture chaos (`capture-chaos.test.js`), and handoff chaos + 5,000-message `PerformanceObserver` E2E (`chaos-and-perf.spec.js`).
- **Live-Test Kit & Diagnostics**: Added `docs/LIVE-TEST-KIT.md`, `.github/ISSUE_TEMPLATE/live_test_result.md`, **Verbose diagnostics** toggle (`?phero_debug=1`), and one-click **Copy full test report** with hashed URLs.

### Fixed
- **Stuck Load-More Loop**: `CaptureOrchestrator` now exits cleanly as `PARTIAL` after 3 stalled iterations when a load-more control remains visible.
- **Empty-Body Markdown Round-Trip**: Found by `fast-check` fuzzing; `parseImportedMarkdown` now preserves messages with empty/whitespace bodies instead of dropping them.

## [0.4.0] — 2026-12-19

### Added
- **Cross-Provider Verification & Destination Limits**: `src/core/capture/provider-verifier.js` for Claude (`uuid`/`parent_message_uuid` chain, duplicates, order) and Gemini (top + quiet-period proof required for `COMPLETE`), centralized `src/core/context/destination-limits.js` (single source of truth for ChatGPT/Claude/Gemini limits), and `(n parts)` destination banner.
- **Offline Import & Export (`src/core/context/conversation-io.js`, `ImportPanel.jsx`)**: Single-file `.md` (front matter + TOC + dynamic fences), token-free `.json`, browser-native `.zip` decompression via `DecompressionStream`, searchable conversation picker, and `ENDPOINT_CHANGED` fallback button.
- **Demo Mode & Evaluation Matrix**: `npm run demo` (`scripts/demo-server.mjs`, 300-msg local mock server) and `npm run eval` (`scripts/eval-matrix.mjs`, automated matrix writing directly to `docs/EVALUATION.md`).
- **Resilient Capture & UX Polish**: 8-retry exponential backoff (`500ms→30s`), `refreshOn403` scoped to ChatGPT, adaptive inter-page delay, 3× `60s` cooldown resume rounds, legacy mapping fallback, incremental DOM fallback stopping at oldest API ID (`"612 msgs: 600 API + 12 DOM"`), jump-scroll to top, ETA after 3 samples, plain-language error copy (zero `"cursor"` jargon), **What gets sent** token estimate, **Last handoff**, **Recent captures** (metadata-only, max 10), **Export/Import settings**, and **Clear all PHERO data now**.
- **Store Readiness & MCA Documentation**: `store/` (`LISTING.md`, `PERMISSIONS.md`, `PRIVACY-PRACTICES.md`, `SUPPORT.md`), `CONTRIBUTING.md`, `.github/ISSUE_TEMPLATE/capture_incomplete.md`, expanded Mermaid diagrams in `docs/ARCHITECTURE.md`, `docs/TESTING.md`, `docs/LIMITATIONS.md`, and `docs/REPORT-OUTLINE.md`.

### Fixed
- **Windows Packaging Test**: Removed shebangs from `scripts/package-extension.js` and `scripts/check-bundle-size.js`, added `listZipEntries()` checks, added `beforeAll` build guard, and added `npm run check`. All unit tests pass on Windows.

## [0.3.0] — 2026-12-19

### Added
- **Independent Completeness Verification (`src/adapters/chatgpt/completeness.js`)**: Seven independent checks (`PAGINATION_END`, `HEAD_IS_ROOT`, `TAIL_IS_CURRENT`, `CHAIN_INTEGRITY`, `NO_DUPLICATES`, `ORDER`, `CURSOR_PROGRESS`, `COUNT_CONSISTENCY`) with machine-readable reason codes. Never upgrades to `COMPLETE` on count alone.
- **Per-Role Breakdown & Branch Handling**: Counts `user`, `assistant`, `system`, `tool`, `hidden`, `other`, and `visibleTurns`; reports `Active branch only (n alternate answers skipped)`; adds `Include tool and system messages` option (excluded from `.md` by default, still counted).
- **SHA-256 Verification Report**: Privacy-safe report containing only SHA-256 hashes of message IDs, check results, role counts, page sizes, elapsed ms, and endpoint variant. Added **Copy verification report** button and included report in **Copy diagnostic info**.
- **Ground-Truth Export Comparison CLI (`npm run verify:export`)**: Streaming comparison of `conversations.json`, sharded `conversations-*.json`, or `.zip` exports against a PHERO verification report, reporting `PASS`/`FAIL` and exact `firstMismatchIndex`.
- **10-Minute Partial Capture Resume Cache**: Saves validated pages and last good cursor in tab session storage so **Retry full capture** resumes instead of restarting.
- **Trust UI & Handoff Gate**: Upgraded `CaptureSummaryCard` (COMPLETE green / PARTIAL amber / UNKNOWN grey, expandable **How we verified this**, **Continue anyway (n messages)**, **Retry full capture**), YAML front matter in exported `.md`, and explicit `Partial history: n messages (oldest part missing).` notice in prompts and destination banners.
- **Live Pill Progress Sync**: Floating pill displays pages fetched, messages captured, and elapsed time even after the popup closes; reopening popup reads live status via `PHERO_GET_CAPTURE_STATUS`.
- **Polish & Resilience**: Loading skeletons, 3-step dismissible onboarding card, grouped Settings (**Capture**, **Handoff**, **Privacy**, **Diagnostics**) with **Show tips again** and **Reset to defaults**, `Alt+Shift+P` shortcut, `PheroError` taxonomy (`src/shared/errors.js`), ChatGPT API schema guard (`src/adapters/chatgpt/schema-guard.js`), narrow-viewport banner sizing, 5,000-message perf benchmark, and zero-telemetry Playwright E2E test.
- **Documentation**: Added `docs/VERIFY-COMPLETENESS.md`, `docs/EVALUATION.md`, and `docs/ARCHITECTURE.md`.

### Fixed
- **Stuck `"Preparing <Provider>…"` Loading Banner**: Replaced loading banner with a `role="alert"` warning banner and download/copy fallback in the outer catch and added 30s timeouts around chunk fetch and file attachment.
- **Handoff Lookup & MV3 SW Restart Survival**: Logged exact null reasons (`not found`, `expired`, `targetTabId mismatch`, `destination mismatch`), relaxed `targetTabId` checks when unexpired and destination matches, and persisted metadata before `chrome.tabs.create`.
- **Short File-Mode Prompt Verification**: Verified Claude and Gemini injections by normalized prefix match instead of hardcoded legacy header markers.
- **False `COMPLETE` on DOM Fallback**: Prevented DOM fallback on a partial API capture from falsely upgrading to `COMPLETE` when DOM only mounted an unrelated preview turn.
- **Resume Cursor Tracking**: Removed failed cursor key from `seenCursors` before saving resume cache so retry resumes cleanly.

## [0.1.0] — Initial Release
- Six-direction ChatGPT ↔ Claude ↔ Gemini handoff via popup and floating pill.
- Chunked IndexedDB `.md` transfer, multi-part splitting, outline mode, and selector health diagnostics.
