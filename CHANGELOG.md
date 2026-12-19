# Changelog

All notable changes to PHERO are documented in this file.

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
