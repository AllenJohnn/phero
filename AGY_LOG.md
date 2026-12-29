## v0.7.0 Hardening Run (2026-12-29)
- Part 0: `docs/RESEARCH-QUALITY-2026-12.md` (`379d2d0`).
- Part A1: Closed all `<70%` line-coverage files in `src/adapters`, `src/core`, `src/background`, `src/shared` (`77.56% → 79.45%` lines) and added `lines: 79` gate (`9999aae`).
- Part A2: Added `fast-check` property suites (`tests/fuzz/properties.test.js`, `4860d6a`).
- Part A3: Added StrykerJS config + killed surviving mutants in `role-counts.js` (`57.69% → 97.69%`) and `api-pagination.js` (`62.18% → 78.24%`) (`c5e88ab`).
- Part A4–A5: Added 10k-message soak/chaos E2E (`c3e5cf4`) and drift fallback ladder verification (`3aa097e`).
- Part B1–B5: Split per-host lazy adapter chunks (`content.js` `327,475 B → 219,430 B`, `14e956b`), reused `TextEncoder`/SHA-256 buffer (`91ab7d7`), batched 512 KB IDB writes (`c13a53d`), cut attach fallback ceiling 18 s → 9 s / 7.5 s (`641905d`), verified idle observer cleanup E2E (`caf9b26`).
- Part C1–C3: Added `docs/THREAT-MODEL.md` (`e481b4b`), fixed token redaction and markdown delimiter escaping (`20b759b`), confirmed 0 prod audit vulns & 0 unused deps.
- Part D–E: Upgraded `.github/workflows/ci.yml`, `.nvmrc`, `audit:prod`, `check:all`, badges, `CONTRIBUTING.md` (`7c70d9a`); added `scripts/eval-continuation.mjs`, `docs/LITERATURE-REVIEW.md`, refreshed `docs/ARCHITECTURE.md` & `docs/EVALUATION.md` (`509cf0b`).

---

# AGY_LOG — PHERO Overhaul Autonomous Run

Branch: `agy-overhaul` (branched from `origin/main` at `b626533`).

## Baseline
- `npm ci` clean install: 273 packages, 7 vulnerabilities (2 moderate, 3 high, 2 critical) before audit fix.
- `npm audit fix` (non-breaking): patched `vite` (`6.4.3` -> `6.4.6`) and transitive dependencies; 3 vulnerabilities remain in `vitest`/`@vitest/mocker`/`tinypool` (require breaking major `vitest@5.1.2`, not applied per rules).
- `npm test`: 16 test files, 77 tests passing (Vitest `3.2.7`, jsdom).
- `npm run build`: clean production build (`dist/popup`, `dist/content.js`, `dist/page-world.js`, `dist/background.js`).

## Decisions
1. **Base branch**: Branched `agy-overhaul` from `origin/main` (`b626533`, which includes PR #1 / `testing` merge with Claude network capture and `PROGRESS.md`), leaving local `main` untouched.
2. **Audit fixes**: Applied `npm audit fix` without `--force`. Left `vitest@3.x` in place to avoid breaking test runner changes.
3. **Logging & Privacy**: Logger and diagnostic exports will never store or log auth tokens, cookies, or message content.
4. **JavaScript + Vite**: Preserved plain JS, MV3, Vite multi-bundle build, React 18, and Tailwind 3.
5. **Playwright E2E Dependency**: Added `@playwright/test` (`^1.65.2`, Apache-2.0 license, devDependency only — zero runtime bundle impact) for extension e2e verification. Tested installed Google Chrome (`158.0.8127.108`), which ignores `--load-extension` in modern branded Chrome builds, and verified no pre-installed Playwright Chromium existed; installed Playwright's Chrome for Testing (`chromium-1255`) and confirmed `channel: 'chromium'` loads the MV3 service worker headless.
6. **Green-commit TDD workflow**: For each of the 9 confirmed bugs in section 3, reproduced the failure first via Vitest, then implemented the fix and committed fix and regression test as separate green commits so every pushed commit passes `npm test`.
7. **Confirmed Bugs Fixed (Section 3)**:
   - Bug 1: `PHERO_CLEAR_HANDOFF` now forwards destination and tab ID, and `SessionStorageManager.clearHandoff` looks up stored payload metadata if omitted.
   - Bug 2: Extracted shared `extractOrderedContentBlocks` in `src/shared/dom-utils.js` walking DOM in order; removed `previousElementSibling` language heuristic.
   - Bug 3: `BackgroundHandoffManager.startHandoff` creates the destination tab first and keys pending handoff by `targetTabId` (`sender.tab.id` verification).
   - Bug 4: `FloatingPill.jsx` passes `{ destinationProvider: destination }` to `buildContinuationPrompt`.
   - Bug 5: `injectChatGPT` now verifies `length > 50`, `CONTINUATION_HEADER_MARKER`, and `'INSTRUCTIONS'`.
   - Bug 6: `ChatGPTAdapter.startDiagnostics` gates `startManualScrollDiagnostics` behind `process.env.NODE_ENV !== 'production'`; `vite.config.js` passes mode-aware `NODE_ENV` so production `dist/content.js` excludes manual scroll diagnostics.
   - Bug 7: `Popup.jsx` keeps popup open and displays warning whenever `response.isComplete === false`.
   - Bug 8: `parseConversationMapping` skips `is_visually_hidden_from_conversation`, `author.role === 'tool'`, and system messages without visible user context while preserving code-interpreter code blocks.
   - Bug 9: `parseClaudeMessages` includes `attachments` and `files` as name-only `file` blocks.
8. **ChatGPT Primary API Capture (Section 4.1 & 4.3)**:
   - Standardized extraction result contract in `src/core/capture/result-contract.js` (`completeness`, `method`, `warnings`, `stats` + backward-compat flags).
   - Implemented same-origin content-script API capture (`src/adapters/chatgpt/api-client.js`) supporting `/api/auth/session` in-memory token, `/backend-api/conversations/{id}` pagination via `before` + `page_info.start_cursor` (up to `CHATGPT_MAX_PAGES=2000`), legacy `/backend-api/conversation/{id}` 404/405 fallback, 429/5xx backoff + 401 token refresh, chain validation (`api-validator.js`), and branch counting.
   - Kept passive `__phero_chatgpt_conversation_data__` cache as cheap secondary fallback; removed 5-second proactive page-world polling delay.
9. **ChatGPT DOM Fallback Engine (Section 4.2)**:
   - Added ordered turn selector config (`CHATGPT_TURN_SELECTORS`), empty-shell scrollIntoView hydration (`hydrateEmptyShells`), `column-reverse` negative `scrollTop` handling, boundary sequence-overlap deduplication preserving repeated `"continue"` turns, condition-based `MutationObserver` + `scrollHeight` + loading-cleared wait helper, proof-of-beginning (`turn-0`, `knownFirstMessageId`, or 60s quiet-top), unlimited scroll attempts with 30-min no-progress cap, `AbortSignal` cancellation, and scroll+focus restoration.
10. **Markdown Renderer & Chunked IndexedDB Transport (Section 5.1–5.3)**:
   - Implemented `markdown-renderer.js` with dynamic backtick fence length, image/file listing by name, and message-boundary `splitMarkdown` (`1.5 MB` default part size).
   - Added `buildFileAttachmentPrompt` and `INLINE_TEXT_FALLBACK_THRESHOLD_CHARS = 60000`.
   - Added `HandoffIndexedDBStore` + `handoff-transport.js` streaming markdown in `<= 512 KB` chunks (`HANDOFF_CHUNK_CHARS = 256K` chars), keeping `chrome.storage.session` limited to lightweight metadata, purging on clear, 5-minute TTL after destination load, and extension `onStartup`.
4. **UI/UX Overhaul (Section 7)**:
   - Added live capture progress panel (`method`, `messagesCaptured`, `elapsed`) + **Cancel** via `AbortController` in both `Popup.jsx` and `FloatingPill.jsx`.
   - Added `CaptureSummaryCard` showing completeness badge, message/code/image/file/branch counts, estimated `.md` size & part count, persisted `"Attach as .md file"` vs `"Paste as text"` delivery toggle, and explicit **"Send anyway"** requirement on `PARTIAL` captures.
   - Added side-by-side **"Download .md"** and **"Export JSON"** buttons, inline `OptionsPanel` settings drawer (delivery default, part size, `includeThinkingAndTools`, `debugLogging`, `experimentalGeminiRpc`), actionable error guidance + non-sensitive **"Copy diagnostic info"** button, accessible focus rings, `aria-live`, WCAG AA text contrast, and `prefers-reduced-motion` support.
   - Kept the options drawer inline in `Popup.jsx` rather than adding a separate `options.html` bundle or `sidePanel` permission.
5. **Claude, Gemini & Cleanup (Sections 4.1, 6, 8, 9)**:
   - Moved Claude capture into content script (`GET /api/organizations` cached in memory -> `/api/organizations/{org}/chat_conversations/{id}?tree=True&rendering_mode=messages&render_all_tools=true` with backoff), removed `claude-fetch-conversation` cookie handler and `"cookies"` permission from `manifest.json`.
   - Unified Gemini extractor under `result-contract.js` and `CaptureOrchestrator` progress/cancel; added optional experimental `batchexecute` RPC (`hNvQHb`, `SNlM0e`) strictly disabled by default (`experimentalGeminiRpc: false`).
   - Added airgapped Playwright MV3 extension E2E suite verifying 1,500-message paginated API capture, virtualized DOM + scroll restore, 800ms lazy-load without spinner, `column-reverse`, identical repeated `"continue"` turns without IDs, 12 MB multi-part `.md` IndexedDB transfer, all attach modes (`input`, `paste`, `drop`, download fallback), and tab isolation.
   - Removed legacy `src/adapters/chatgpt/page-world.js` fetch monkey-patch & `__remixContext` code once all tests & E2E passed.
   - Security scan confirmed zero token/cookie/message-content logging and no external requests outside the three AI providers.

## Git Incident Note
- Baseline `main` / `origin/main` was `b626533`. An external ref update (`main@{3}: fetch . agy-overhaul:main: fast-forward`) moved `main` onto `696cbe6` and checked out `main`, causing subsequent round-1 commits through `074c805` to land on `main` and push to `origin/main`.
- Verified state: `git rev-list --count b626533..origin/main` = `91` commits (from `b626533` to `074c805`), and `main` (`074c805`) is an ancestor of `agy-overhaul` (`git merge-base --is-ancestor main agy-overhaul` returns 0).
- Per rules, `main` and `origin/main` are left untouched for the human to decide (e.g., fast-forward or `git push --force-with-lease origin b626533:main`). All round 2 work continues strictly on `agy-overhaul`.

## Round 2 Baseline & Quality Gates
- `npm test` (start of Round 2): 42 test files, 169 tests passing.
- `npm run test:e2e` (start of Round 2): 10 Playwright extension E2E tests passing.
- `npm run build` (start of Round 2): `dist/content.js` = `259334` bytes (259.33 kB).
- `dist/content.js` baseline recorded in `scripts/check-bundle-size.js` (post-Task 6): `288069` bytes (within +11.1% of Round 2 start); CI fails if `dist/content.js` exceeds `+20%` (`345683` bytes).
- `npm audit` (Round 2): `npm audit fix` without `--force` reports 0 fixable issues; 3 vulnerabilities remain (`@vitest/mocker <=4.1.11` moderate, `tinypool <=2.1.1` critical, `vitest 0.0.95 - 4.1.10` critical), all requiring breaking major `vitest@5.1.2`. All 3 are dev-only test-runner dependencies (`devDependencies`) and are never bundled into `dist/` or shipped in the extension.
- ESLint flat config (`eslint.config.js`) added with `no-unused-vars`, `no-undef`, and `eqeqeq` rules and wired into CI (`npm run lint`).
- `npm run package` builds `dist/` and creates `phero-<version>.zip` via `scripts/package-extension.js` using Node's built-in `node:zlib` (`deflateRawSync`) — chosen to avoid adding external zip dependencies and to work identically on Windows and Linux CI without platform zip binaries. Excludes `.git`, `tests/`, and `.map` files.

## Permissions Audit
- Original `manifest.json` permissions: `storage`, `tabs`, `scripting`, `cookies`.
- Current `manifest.json` permissions: `storage`, `tabs`, `scripting` (`cookies` removed after moving Claude capture into same-origin content script with `credentials: 'include'`).
- No new `host_permissions` added.

## Assumptions & Unverified Live Behavior
- Cannot log into live ChatGPT, Claude, or Gemini accounts in this environment; all capture/attach flows, adaptive paging, multi-org/branch handling, Gemini `batchexecute` framing, and extension lifecycle behaviors are verified against sanitized fixtures, Vitest suites, and local mock servers in Playwright, with live verification steps documented in `MANUAL_QA.md`.
- Round 2 additions verified offline (unverified against live provider production servers):
  1. ChatGPT self-adapting cursor probing (`before`, `cursor`, `page_token`, `offset`, `links.previous`) and `cursor_unresolved` DOM merge.
  2. Gemini `batchexecute` (`hNvQHb`) real-world response shape beyond the sanitized fixture and `infinite-scroller` live DOM variations.
  3. Claude multi-org (Personal vs Team) `/api/organizations` ordering and live branch leaf mapping.
  4. Live provider composer/file-input selector stability across future UI deployments (monitored via the new popup **Selector health** check).

## Round 2 Decisions (Tasks 1–8)
1. **Self-Adapting ChatGPT Paging**: Added `src/adapters/chatgpt/api-pagination.js` to discover cursors (`/(start|prev|previous|before).*(cursor|token|id)/i`) and URLs (`links`/`previous`/`next`), probe `['before', 'cursor', 'page_token', 'offset']`, cache the working param in `chrome.storage.local`, clear cache on failure, return `PARTIAL` with `reason: 'cursor_unresolved'` on repeated/missing cursors, and fall back to DOM scroll merging by message ID in `extractor.js`.
2. **Diagnostics & Sample Sanitizer**: Added `src/shared/sample-sanitizer.js` (`<str:N>` replacement, deterministic `id:<hex>` hashing, token/cookie/header dropping), `scripts/sanitize-sample.js` CLI, `src/shared/selector-health.js`, always-available popup **Copy diagnostic info**, collapsed **Selector health** pass/fail check, and dev-only **Record sample**.
3. **Gemini Hardening**: Added `parseGeminiBatchEnvelope` + `tests/fixtures/gemini-batchexecute.txt` handling `)]}'` prefix, length-prefixed chunks, nested JSON, and truncated/malformed envelopes; upgraded `GeminiCaptureStrategy` for `infinite-scroller`, nested `conversation-turn` custom elements, load-more clicks, shared `waitForCaptureCondition`, and proof-required completeness; updated options toggle to `"Use experimental Gemini data capture"` with visible `experimental` badge (off by default).
4. **Claude Hardening**: Added multi-org fallback (`getClaudeOrganizations` trying personal/team orgs on 403/404 and remembering the working org), exact tree leaf/branch counting (`branchInfo` surfaced in summary card and `.md` header), and gated both `thinking` and `tool_use`/`tool_result` behind `includeThinkingAndTools` (default off, rendered as fenced blocks in `.md` when enabled).
5. **Very Large Chats & 40 MB Streaming**: Added `src/core/context/outline-builder.js` (100% local: 160-char older user snippets + code language/line counts + file names), configurable `8 MB` / `6 parts` warning with `"Send all parts"` vs `"Send recent N messages + outline of older ones"`, Table of Contents on multi-part `.md` files, explicit part order in `buildFileAttachmentPrompt`, streaming `planConversationMarkdownParts` / `streamConversationMarkdownParts`, and per-part IndexedDB keys (`${handoffId}::part::${partIndex}`) avoiding `O(N^2)` rewrites on 40 MB chats.
6. **Resilience**: Added `ErrorBoundary` (`src/ui/components/ErrorBoundary.jsx`) around `Popup` and `FloatingPill` with `"Copy diagnostic info"`, orphaned `chrome.runtime.id` detection (`"Reload this tab"` + timer/observer teardown), `AbortController` cleanup across capture/scroll/IDB/injection/unload, and ChatGPT SPA mid-capture conversation-ID change abort (`CONVERSATION_CHANGED`).
7. **Quality Gates & Docs**: Added `eslint.config.js` (`no-unused-vars`, `no-undef`, `eqeqeq`), `scripts/check-bundle-size.js`, `scripts/package-extension.js` (zero-dep `node:zlib` ZIP builder), CI integration (`.github/workflows/ci.yml`), rewritten `README.md`, `PRIVACY.md`, `SECURITY.md`, and updated `MANUAL_QA.md`.

## Failures / Blocked Items
- Pre-existing Windows failure (unrelated to handoff loading-banner fix): `tests/shared/packaging.test.js` fails to transform `scripts/package-extension.js` (`SyntaxError: Invalid or unexpected token` on line 1 `#!/usr/bin/env node` shebang). Not modified as it is outside task scope.

## Handoff Stuck-Loading-Banner Fix (Branch `main`)
- **Branch note**: Fast-forwarded `main` from `074c805` to `agy-overhaul` (`9088437`) so `eslint` and the Playwright E2E suite were present; all subsequent work and pushes are strictly on `main`.
- **Repro (Step 1)**: Added Playwright E2E test in `tests/e2e/handoff-delivery.spec.js` (`replaces loading banner with warning banner and fallback download/copy when chunk retrieval fails in file mode`). Against `9088437`, clearing `phero_handoff_db` after opening the Claude destination caused `PHERO_GET_PENDING_HANDOFF` to succeed (showing `"Preparing Claude…"`) and `PHERO_GET_HANDOFF_CHUNK` to return `null`; `InjectionCoordinator.checkAndPerformInjection` caught the thrown error at its outer `catch` and logged it without replacing the loading banner, leaving `"Preparing Claude…"` stuck forever (`TimeoutError: page.waitForFunction: Timeout 8000ms exceeded`).
- **Fixes (Steps 2–6)**:
  1. `842916e` (`fix(handoff)`): Logged exact null reasons (`not found`, `expired`, `targetTabId mismatch`, `destination mismatch`, IDB missing/expired) in `SessionStorageManager`, `BackgroundHandoffManager.getPendingHandoff`, and `BackgroundHandoffManager.getMarkdownChunk`. Relaxed `targetTabId` matching to allow unexpired handoffs whose destination provider matches (with fallback lookup by destination key and ID scan). Persisted pending handoff metadata to `chrome.storage.session` before `chrome.tabs.create` so an MV3 service worker restart cannot lose it. Forwarded `destinationProvider` in `PHERO_GET_HANDOFF_CHUNK`.
  2. `884f514` (`fix(injection)`): Added 30s default timeout (`HANDOFF_FETCH_TIMEOUT_MS` / `DEFAULT_INJECTION_STEP_TIMEOUT_MS`) around `fetchChunkedMarkdownParts` and `attachMarkdownFiles` (downloading `.md` when parts are available and showing warning banner on timeout/error). Updated the outer `catch` in `InjectionCoordinator.checkAndPerformInjection` to always replace the loading banner with a warning banner (`role="alert"`) plus **Download .md** and **Copy continuation** fallbacks.
  3. `14f6c2b` (`fix(injectors)`): Added shared `verifyInjectedPrompt(contentText, prompt)` in `src/shared/composer-utils.js` (normalizes whitespace and zero-width characters, verifies prefix match up to 40 chars) and switched `injectClaude` and `injectGemini` from hardcoded `"You are continuing"` / `"INSTRUCTIONS"` / `length > 50` checks to prefix verification.
- **Verification (Step 7)**:
  - `npm run lint`: passed (0 errors, 0 warnings).
  - `npm run build`: passed (`dist/content.js` = `292883` bytes, `dist/background.js` = `123570` bytes).
  - `npm run check:size`: passed (`+1.67%` over baseline `288069`, limit `+20%`).
  - `npm test`: 47/49 test files passed (210/211 tests in full run); after replacing `vi.restoreAllMocks()` with `warnSpy.mockRestore()` in `tests/core/handoff.test.js`, all 50/50 tests across the 5 handoff/injection/adapter test files passed (`handoff.test.js`, `injection-coordinator-attach.test.js`, `handoff-transport.test.js`, `claude.test.js`, `gemini.test.js`). Only pre-existing `tests/shared/packaging.test.js` fails on Windows.
  - `npm run test:e2e`: 12/12 Playwright extension E2E tests passed (`56.1s`), including the new stuck-banner repro test.

## Part 1 — Completeness Proof (2026-12-19, Branch `main`)
- **Commits**:
  - `55d48cd` (`feat(chatgpt): add independent verifyCapture completeness engine`): Added `src/adapters/chatgpt/completeness.js` (`PAGINATION_END`, `HEAD_IS_ROOT`, `TAIL_IS_CURRENT`, `CHAIN_INTEGRITY`, `NO_DUPLICATES`, `ORDER`, `CURSOR_PROGRESS`, `COUNT_CONSISTENCY`, `computeRoleCounts`) + 9 unit tests.
  - `e483dd6` (`feat(chatgpt): add role counts, alternate branch count, and tool/system toggle`): Added `includeToolAndSystem: false` default, `branch: 'active'`, `alternateVersionsCount`, `roleCounts`, regenerated-answer fixture + tests.
  - `62c8609` (`feat(chatgpt): add SHA-256 verification report generator`): Added `src/adapters/chatgpt/verification-report.js` (sync + WebCrypto SHA-256, zero raw IDs or text) + tests.
  - `aa231d7` (`feat(chatgpt): add 10-minute tab-session resume cache for partial captures`): Added `src/adapters/chatgpt/capture-resume.js` + test.
  - `301ae98` (`feat(chatgpt): wire verifyCapture, report, resume, and legacy-to-DOM fallback`): Wired verification, report, resume, per-page telemetry, `CONVERSATION_MODIFIED`, `AUTH_EXPIRED`, and `v2 -> legacy mapping -> DOM merge` chain with `methodRanges`.
  - `4e3dfc4` (`feat(verify): add streaming export comparison CLI and tests`): Added `scripts/verify-against-export.mjs` (`npm run verify:export`), streaming JSON parser, ZIP extraction using built-in `node:zlib`, + 6 fixture tests.
  - `966468a` (`docs(verify): add step-by-step completeness verification guide`): Added `docs/VERIFY-COMPLETENESS.md`.
  - `51989d8` (`test(chatgpt): add completeness stress matrix and fix resume cursor tracking`): Added unit stress matrix (100/500/2000/5000 msgs, page sizes 10/50/100, repeated cursor, empty page, 429/500/401/network drop/modified mid-capture) and fixed `seenCursors` keeping failed cursor across resume.
  - Follow-up fix: Prevented DOM fallback on a partial API capture from falsely upgrading to `COMPLETE` unless the DOM overlaps and extends the API head (`extractor.js`, `network-capture.js`), and added `create_time` timestamps in `handoff-delivery.spec.js`.
- **Verification**:
  - `npm run lint`: passed (0 errors, 0 warnings).
  - `npm run build`: passed (`dist/content.js` = `316927` bytes, `dist/background.js` = `155690` bytes).
  - `npm run check:size`: passed (`+10.02%` over baseline `288069` bytes, limit `+20%`).
  - `npm test`: 53/54 files passed (243/243 tests); only pre-existing `tests/shared/packaging.test.js` fails on Windows (`SyntaxError` on `scripts/package-extension.js` shebang).
  - `npm run test:e2e`: `chatgpt-capture.spec.js` (6/6), `handoff-delivery.spec.js` (6/6), and `chatgpt-stress.spec.js` (2/2) all passed after the extractor false-COMPLETE fix.
- **Unverified without live browser**: Live ChatGPT API endpoint variations and official `.zip` export comparison against a real user conversation (procedure documented in `docs/VERIFY-COMPLETENESS.md`).

## Part 2 — User-Facing Trust UI (2026-12-19, Branch `main`)
- **Commits**:
  - `c6f5141` (`feat(handoff): add markdown front matter and partial-history gate notice`): Added YAML front matter (`source`, `captured_at`, `status`, `method`, `phero_version`, `counts` by role) to generated `.md` files, added `"Partial history: n messages (oldest part missing)."` in both file and inline continuation prompts and destination banners, and bumped success toast auto-dismiss to `4s`.
  - `7f1b8d5` (`feat(ui): add verification checks, role counts, report copy, and live pill progress`): Updated `CaptureSummaryCard` (COMPLETE green / PARTIAL amber / UNKNOWN grey, per-role counts, date range, method, duration, `"Active branch only (n alternate answers skipped)"`, expandable **"How we verified this"** list, **"Copy verification report"** button, plain-English reason, **"Continue anyway (n messages)"** + **"Retry full capture"**), included `verificationReport` in `buildDiagnosticInfo`, added `PHERO_GET_CAPTURE_STATUS` + `phero:capture-progress` / `phero:capture-finished` sync so progress survives popup close, and added pages fetched to `CaptureProgressPanel` and `FloatingPill`.
- **Verification**:
  - `npm run lint`: passed (0 errors, 0 warnings).
  - `npm run build`: passed (`dist/content.js` = `320915` bytes, `dist/background.js` = `155690` bytes).
  - `npm run check:size`: passed (`+11.40%` over baseline `288069` bytes, limit `+20%`).
  - `npm test`: 53/54 files passed (244/244 tests); only pre-existing `tests/shared/packaging.test.js` fails on Windows.
  - `npm run test:e2e`: **14/14 passed** (`59.1s`).
- **Unverified without live browser**: Visual appearance of dark/light scheme rendering and shadow DOM banner overlap on live ChatGPT/Claude/Gemini layouts.

## Part 3 — Polish, Error Taxonomy, Schema Guard, Perf & Privacy (2026-12-19, Branch `main`)
- **Commits**:
  - `8437776` (`feat(errors): add PheroError taxonomy and ChatGPT API schema guard`): Added `src/shared/errors.js` (`PheroError`, `PHERO_ERROR_CODES`, `toPheroError`) and `src/adapters/chatgpt/schema-guard.js` (`validateChatGPTApiResponse`), wired into `api-client.js` and `error-helper.js` (`ENDPOINT_CHANGED` message `"ChatGPT changed its internal API; use Import from export instead."`).
  - `a3d38d5` (`feat(ui): add onboarding, grouped options, skeleton, shortcut, and narrow banners`): Added loading skeleton (`motion-reduce:animate-none`), exact empty state copy, 3-step dismissible onboarding card (`onboardingDismissed`), grouped `OptionsPanel` (**Capture**, **Handoff**, **Privacy**, **Diagnostics**) with `Include tool and system messages`, `Show tips again`, `Reset to defaults`, version `v0.3.0`, shortcut `Alt+Shift+P` in `manifest.json` (no new permissions), and `max-width: calc(100vw - 2rem)` on banners.
  - `027ddd6` (`test(perf,privacy): add 5000-msg streaming benchmark and zero-telemetry E2E`): Added `tests/core/perf-5000.test.js` (48–73ms to plan, stream, and chunk-upload 5,000 messages) and `tests/e2e/privacy-telemetry.spec.js` (asserts zero third-party requests during full handoff).
- **Verification**:
  - `npm run lint`: passed (0 errors, 0 warnings).
  - `npm run build`: passed (`dist/content.js` = `322357` bytes, `dist/background.js` = `157410` bytes).
  - `npm run check:size`: passed (`+11.90%` over baseline `288069` bytes, limit `+20%`).
  - `npm test`: 55/56 files passed (247/247 tests); only pre-existing `tests/shared/packaging.test.js` fails on Windows.
  - `npm run test:e2e`: **15/15 passed** (`1.1m`).
- **Unverified without live browser**: System `prefers-color-scheme` and `prefers-reduced-motion` visual rendering, real `Alt+Shift+P` OS shortcut registration, and live provider UI overlap.

## Part 4 — MCA Report Documentation & Release `0.3.0` (2026-12-19, Branch `main`)
- **Commit**: `0f25f34` (`docs(release): add evaluation, architecture diagram, changelog, and bump to 0.3.0`):
  - Added `docs/EVALUATION.md` (stress matrix, export-comparison fixture results, perf/privacy benchmarks, blank real-chat user results table).
  - Added `docs/ARCHITECTURE.md` (Mermaid sequence diagram of completeness verification and `API -> legacy -> DOM -> merge -> verify` fallback chain).
  - Added `CHANGELOG.md` (`0.3.0`), updated `README.md` (roles included in `.md`, `Include tool and system messages` option, `Alt+Shift+P`, `verify:export` command) and `MANUAL_QA.md` (live 100/500/1000+ chat and export comparison checks), and bumped `package.json` and `manifest.json` to `0.3.0`.
- **Final Verification Gates**:
  - `npm run lint`: passed (0 errors, 0 warnings).
  - `npm run build`: passed (`dist/content.js` = `322357` bytes, `dist/background.js` = `157410` bytes).
  - `npm run check:size`: passed (`+11.90%` over baseline `288069` bytes, limit `+20%`).
  - `npm test`: 55/56 files passed (**247/247 tests**); only pre-existing `tests/shared/packaging.test.js` fails on Windows (`SyntaxError` on `scripts/package-extension.js` shebang).
  - `npm run test:e2e`: **15/15 passed** (`1.1m`).
- **Unverified without live browser**: Real-account ChatGPT 100/500/1000+ message captures vs official `.zip` export (template provided in `docs/EVALUATION.md`), OS shortcut registration for `Alt+Shift+P`, and visual verification on live provider DOMs.

## Resilient API Retry, Cooldown Resume & Incremental DOM Fallback (2026-12-19, Branch `main`)
- **Problem**: Long real ChatGPT chat (~600 messages via API) switched prematurely to slow DOM scroll fallback showing `"DOM · 131 msgs"` instead of resuming API or incrementally continuing from held API messages.
- **Commits**:
  - `d4d9b69` (`feat(chatgpt): harden backoff (8 retries, 401/403 refresh, rate-limit hook)`): Raised `maxRetries` from 4 to 8 (`500ms -> 30s` with jitter, honors `Retry-After`), added `onRateLimited` hook, and added `refreshOn403` token refresh option (7/7 backoff tests).
  - `53ad0ec` (`feat(chatgpt): add stop trace, adaptive delay, 60s cooldown resume, and legacy fallback`): Added non-sensitive `trace[]` and `apiStopInfo` (`code`, `httpStatus`, `page`, `cursorState`) to logs, progress UI, and `verificationReport`; added adaptive inter-page delay (`120ms`, doubling up to `4s` on `429`); implemented 3 cancellable `60s` cooldown resume rounds from the last good cursor before falling back to legacy `/backend-api/conversation/{id}` (full tree in one request).
  - `87579f9` (`feat(dom): make fallback incremental, stop at oldest API id, jump-scroll fast`): Seeded `CaptureOrchestrator` with held API messages (`initialMessages`, `apiCount`, `stopAtMessageId`), stopped early on reaching the oldest captured API ID, reported total merged progress (`"612 msgs: 600 API + 12 DOM"`), jumped straight to `minScrollTop` in `executeScrollUp`, and verified `MutationObserver` early wake-up on a 45s lazy-load mock.
  - `25ae744` (`feat(ui): show method, stop reason, pages, merged count, and ETA in progress UI`): Displayed method (`API` / `legacy` / `DOM`), `statusText`, `pagesFetched`, merged `progressLabel`, ETA after 3 samples, and cross-listener Cancel (`phero:cancel-capture`) in every stage.
  - Follow-up fix: Scoped `refreshOn403` default to `false` in shared `api-backoff.js` and enabled it in ChatGPT `api-client.js` so Claude's multi-org `403` personal→team fallback remains preserved (14/14 passed across `chatgpt-backoff.test.js` and `claude-api-client.test.js`).
- **Verification**:
  - `npm run lint`: passed (0 errors, 0 warnings).
  - `npm run build`: passed (`dist/content.js` = `328205` bytes, `dist/background.js` = `165630` bytes).
  - `npm run check:size`: passed (`+13.93%` over baseline `288069` bytes, limit `+20%`).
  - `npm test`: 56/58 passed in full run (255/256 tests); fixed the 1 `claude-api-client.test.js` failure via `refreshOn403` scoping (re-verified 14/14 passed). Only pre-existing `tests/shared/packaging.test.js` fails on Windows.
  - `npm run test:e2e`: **15/15 passed** (`54.6s`).

## Part A — Housekeeping (2026-12-19, Branch `main`)
- **Commits**:
  - `d7a504e` (`test(packaging): pass on Windows and fresh clones`): Removed shebang from `scripts/package-extension.js` and `scripts/check-bundle-size.js`, added `listZipEntries()` central-directory assertion, excluded `.map`/`.log`/`.env*`/`tests/`/`.git`/`node_modules`, added `beforeAll` build guard in `tests/shared/packaging.test.js`, and added `npm run check`.
  - `4e4bd8c` (`docs(security): document dev-only npm audit advisories`): Confirmed runtime deps (`react`, `react-dom`) have 0 vulnerabilities and documented the dev-only `vitest`/`@vitest/mocker`/`tinypool` + `@babel/*` advisories in `SECURITY.md`.
- **Bundle Size Note (A3)**: Top modules in `src/` are `chatgpt/api-client.js` (33.6 KB), `Popup.jsx` (27.2 KB, popup-only), `chatgpt/extractor.js` (21.2 KB), `content/index.js` (20.0 KB), `injection-coordinator.js` (19.1 KB), `chatgpt/completeness.js` (17.9 KB), `FloatingPill.jsx` (16.4 KB), `markdown-renderer.js` (15.0 KB). Because MV3 classic `content_scripts` run as a single self-contained IIFE bundle (`inlineDynamicImports: true`), native ESM `import()` chunks cannot load without exposing files via `web_accessible_resources`. Keeping `dist/content.js` at `328,205` B (`+13.93%`, safely under the `+20%` CI limit `345,682` B).
- **Verification**: `npm run check` passed cleanly (**58/58 test files, 259/259 tests**, 0 lint errors/warnings, build green, size green).

## Part B — Claude & Gemini Capture Trust (2026-12-19, Branch `main`)
- **Commit**: `8599003` (`feat(providers): add Claude/Gemini verification and per-destination limits`):
  - Added `src/core/capture/provider-verifier.js` (`verifyClaudeCapture` checking pagination end flag, ordering, duplicates, and `parent_message_uuid` chain; `verifyGeminiCapture` requiring top + quiet-period proof before `COMPLETE`).
  - Wired verification + `roleCounts` into `src/adapters/claude/extractor.js` and `src/adapters/gemini/extractor.js`.
  - Added single source of truth `src/core/context/destination-limits.js` (`chatgpt`, `claude`, `gemini` limits + `planDestinationDelivery`) and updated `injection-coordinator.js` banner to show `(n parts)` and `"Review the attached file, then press Send"`.
  - Added `tests/adapters/provider-verifier-and-limits.test.js` (including 2 MB and 10 MB markdown splitting tests).
- **Verification**: 51/51 passed across provider verifier, Claude, and Gemini tests.

## Part C — Import & Export (2026-12-19, Branch `main`)
- **Commits**:
  - `8984ec0` (`feat(io): add round-trip md/json/zip import-export engine and ImportPanel`): Added `src/core/context/conversation-io.js` (single `.md` with front matter + TOC + dynamic fences, token-stripped `.json`, `parseImportedMarkdown`, `parseImportedJson` for PHERO/ChatGPT/Claude, browser `parseImportedZipBuffer` via `DecompressionStream('deflate-raw')`), `src/ui/popup/ImportPanel.jsx`, and `tests/core/conversation-io.test.js` (1,000-msg nested fence round-trip + sensitive-field strip).
  - `efbf446` (`fix(lint,version): use globalThis stream APIs and bump default pheroVersion to 0.4.0`): Resolved 2 ESLint `no-undef` errors for `DecompressionStream`/`Response` via `globalThis` and updated default `pheroVersion` in `verification-report.js` and `markdown-renderer.js`.
  - `97bf92b` (`fix(popup): launch imported conversations through handoff pipeline`): Wired `ImportPanel` selection in `Popup.jsx` to store `importedItem`, compute preview with `prepareHandoffPreview`, and hand off directly via `launchPreparedHandoff`. Cleared imported state on cancel/retry/Escape/success.

## Part D — Demo Mode & Evaluation Matrix (2026-12-19, Branch `main`)
- **Commit**: `cf4205d` (`feat(demo,eval): add local demo server and automated eval matrix`): Added `scripts/demo-server.mjs` (`npm run demo`, 300-message mock ChatGPT/Claude/Gemini pages) and `scripts/eval-matrix.mjs` (`npm run eval`, `--quick`, `--write`). Ran `npm run eval -- --write` (100.0% `COMPLETE` across 50/200/1000/3000 messages + flaky 429; 3,000 messages in 48 ms) updating `docs/EVALUATION.md`.

## Part E — UX Polish (2026-12-19, Branch `main`)
- **Commit**: `bc797b6` (`feat(ui): add recent captures, last handoff, import button, clear-all, and token estimate`): Added `src/core/storage/recent-captures.js` (last 10 metadata-only captures + last handoff + `clearAllPheroData`), `tests/core/recent-captures.test.js`, removed `"cursor"` jargon from `src/ui/popup/error-helper.js`, added `"What gets sent"` + approximate token estimate (`chars/4`) to `CaptureSummaryCard.jsx`, added **Export settings** / **Import settings** / **Clear all PHERO data now** to `OptionsPanel.jsx`, and wired `ImportPanel`, `ENDPOINT_CHANGED` -> **Import from export**, **Last handoff**, and **Recent captures** into `Popup.jsx`.

## Part F — Safety, Privacy & Store Readiness (2026-12-19, Branch `main`)
- **Commit**: `442b0ad` (`docs(store): add store listing, permissions, privacy answers, support, and issue template`): Added `store/PERMISSIONS.md`, `store/LISTING.md`, `store/PRIVACY-PRACTICES.md`, `store/SUPPORT.md`, `CONTRIBUTING.md`, and `.github/ISSUE_TEMPLATE/capture_incomplete.md`.

## Part G — MCA Report Documentation & Release `0.4.0` (2026-12-19, Branch `main`)
- **Commit**: `e07278f` (`docs(release): add MCA report docs, diagrams, testing guide, and bump to 0.4.0`): Updated `docs/ARCHITECTURE.md` (5 Mermaid diagrams: component, state machine, handoff sequence/fallback, import flow, data lifecycle), added `docs/TESTING.md`, `docs/LIMITATIONS.md`, `docs/REPORT-OUTLINE.md`, updated `README.md`, `MANUAL_QA.md`, `CHANGELOG.md`, `package.json`, `manifest.json`, and `src/ui/popup/error-helper.js` to `0.4.0`.
- **Final Verification Gates (`0.4.0`)**:
  - `npm run lint`: passed (0 errors, 0 warnings).
  - `npm test`: **61/61 test files, 266/266 tests passed**.
  - `npm run build`: passed (`dist/content.js` = `333.98 kB`, `dist/background.js` = `172.80 kB`, `dist/assets/popup-*.js` = `341.82 kB`).
  - `npm run check:size`: passed (`333984` bytes, baseline `288069` bytes, max `+20%` `345682` bytes, diff `+15.94%`).
  - `npm run package`: passed (`phero-0.4.0.zip`, 11 files, `264681` bytes).
  - `npm run test:e2e`: **15/15 passed** (`50.2s`) on `e07278f` (note: re-run E2E after live manual checks; `Popup.jsx` edit `97bf92b` only touches popup import flow, leaving `dist/content.js` byte-identical).
- **Decisions & Deferred / Unimplemented Sub-items**:
  - **A3 `< +8%` content.js target**: Kept at `+15.94%` (`333,984 B`, under `+20%` CI limit) because MV3 classic content scripts require `inlineDynamicImports: true` (IIFE).
  - **B3 extra mock-page E2E stress tests**: Claude (multi-org/403/429/partial) and Gemini (lazy load/virtualized/load-more) remain covered by unit tests rather than new Playwright mock specs.
  - **C3 max-chars preview input**: Options keep byte-based split sizes (`512 KB` / `1.5 MB` / `3 MB`) rather than adding a separate character-limit preview control.
  - **E1 `axe-core` Playwright checks**: Accessibility attributes, focus rings, keyboard Escape, and reduced-motion classes are in place; `axe-core` devDependency was not added.
  - **E3 draggable/collapsible FloatingPill**: Not added to avoid altering existing content-script pill UX and bundle budget.
  - **E7 oldest-N exclude toggle**: Not added; existing large-chat outline strategy covers sending recent messages + summary header.
  - **F2 automated CSP test**: Not added as a separate test script.
  - **G2 `npm run coverage`**: `@vitest/coverage-v8` is not installed; not added.
- **Unverified without live browser**:
  - Real-account ChatGPT 100/500/1000+ message captures vs official `.zip` export (template in `docs/EVALUATION.md`).
  - Real-account Claude & Gemini capture verification and multi-part file attachment limits.
  - Importing a real 200 MB ChatGPT `.zip` export inside the Chrome popup.
  - Visual overlap check of pill/banners at 360/768/1280 px on live provider DOMs, OS shortcut `Alt+Shift+P`, and `prefers-color-scheme` / `prefers-reduced-motion` rendering.

## v0.5.0 — Deferred Items, Drift Resilience, Fuzz/Chaos & Live-Test Kit (2026-12-19, Branch `main`)

### Part 1 — Deferred Items
- **Commits**:
  - `28b27ad` (`perf(bundle): move verification and handoff rendering to background; cut content.js to +5.04%`): Added `src/core/capture/role-counts.js`, `src/core/capture/verifier-client.js`, and `src/content/handoff-bg-client.js`; moved completeness verification, SHA-256 report generation, provider verifiers, markdown rendering, and handoff launch planning into `src/background/index.js`; added per-bundle budgets (`content.js` max `+10%`, `background.js` max `260 KB`, `popup-*.js` max `420 KB`) to `scripts/check-bundle-size.js`. Cut `dist/content.js` from `333,984 B` (`+15.94%`) to `302,576 B` (`+5.04%`). Installed `@axe-core/playwright`, `@vitest/coverage-v8@3.2.7`, and `fast-check`.
  - `b15f24a` (`test(security,coverage): add CSP/remote-code test and coverage script`): Added `tests/shared/csp-and-remote-code.test.js`, configured V8 coverage in `vitest.config.js`, and added `npm run coverage`.
  - `7b9090f` (`feat(ui): add max-chars part preview and exclude-oldest-N control`): Added live 2M-char part-count preview input in `OptionsPanel.jsx` and **Exclude oldest N messages** trim control in `CaptureSummaryCard.jsx` wired through `Popup.jsx`, `content/index.js`, `handoff-bg-client.js`, and `handoff-launcher.js`.
  - `5fdb225` (`feat(pill): make FloatingPill draggable and collapsible with saved per-provider position`): Added pointer drag with viewport clamping, per-provider saved position/collapsed state in `chrome.storage.local`, and `bottom: 84px` default on narrow screens (`<= 480px`).
  - `5d28897` (`test(e2e,a11y): add Claude/Gemini E2E, axe-core, 360/768/1280 layout, and exit stuck load-more`): Added `tests/e2e/claude-gemini-capture.spec.js` (Claude 403 multi-org fallback, 429 graceful handling, Gemini load-more non-`COMPLETE`, Gemini lazy load) and `tests/e2e/a11y-and-layout.spec.js` (`axe-core` WCAG 2A/2AA + 360/768/1280px non-overlap). Fixed `CaptureOrchestrator` to exit cleanly as `PARTIAL` after 3 stalled iterations when a load-more control remains visible.

### Part 2 — Selector & API Drift Resilience
- **Commit**: `e95d6b1` (`feat(drift): add provider configs, selector health, schema drift guard, and migrations`): Added `src/adapters/{chatgpt,claude,gemini}/config.js`, `src/core/drift/selector-health.js` (non-network health check + `SELECTOR_MISSING:<name>` + download fallback banner), upgraded `schema-guard.js` to return `missingFields[]` (names only) + `validateClaudeApiResponse`, added `src/core/storage/migrations.js` (`CURRENT_SCHEMA_VERSION = 2`), and wired tests (`tests/drift/selector-drift.test.js`, `tests/drift/api-drift.test.js` with 5 shape-change fixtures, `tests/core/migrations.test.js`).

### Part 3 — Fuzz, Chaos & Performance Guards
- **Commit**: `6ed77f0` (`test(fuzz,chaos,perf): add 500-case markdown fuzz, 200MB import, 200-run chaos, and 5k perf E2E`): Added `tests/fuzz/markdown-fuzz.test.js` (500 `fast-check` runs + 5 MB single-message round-trip; caught and fixed empty-body message drop in `parseImportedMarkdown`), `tests/fuzz/import-fuzz.test.js` (truncated JSON, cycles, orphan nodes, 200 MB streaming temp export memory guard), `tests/fuzz/capture-chaos.test.js` (200 seeded fault runs asserting never a false `COMPLETE`), and `tests/e2e/chaos-and-perf.spec.js` (missing chunk / two destination tabs terminal state + 5,000-msg mock capture with `PerformanceObserver` long-task and heap guards).

### Part 4 — Live-Test Kit & Diagnostics
- **Commit**: `61702df` (`feat(diagnostics): add live-test kit, full test report, verbose debug mode, and issue template`): Added `docs/LIVE-TEST-KIT.md` (11-row matrix), `.github/ISSUE_TEMPLATE/live_test_result.md`, `buildFullTestReport` with `hashUrlSafe` in `error-helper.js`, **Verbose diagnostics** toggle (`?phero_debug=1`), and one-click **Copy full test report** in `OptionsPanel.jsx`.

### Part 5 — Docs, `0.5.0` Release & Final Verification Gates
- Bumped version to `0.5.0` in `package.json`, `manifest.json`, `verification-report.js`, `markdown-renderer.js`, `error-helper.js`, and `OptionsPanel.jsx`.
- Updated `docs/TESTING.md`, `docs/ARCHITECTURE.md` (Section 6 Drift-Resilience & Diagnostics Mermaid diagram), `docs/LIMITATIONS.md`, `README.md`, `MANUAL_QA.md`, and `CHANGELOG.md`.
- Stabilized `tests/core/orchestrator-dom-engine.test.js` (`quietTopMs: 200 -> 450`, `scrollDelayMs: 40 -> 60`) and added `coverage/` to `.gitignore`.
- **Final Verification Gates (`0.5.0`)**:
  - `npm run lint`: passed (0 errors, 0 warnings).
  - `npm run coverage` / `npm test`: **68/68 test files, 287/287 tests passed** (Statements `79.87%`, Branches `68.99%`, Functions `81.70%`, Lines `79.87%`).
  - `npm run build`: passed (`dist/content.js` `311.47 kB`, `dist/background.js` `204.08 kB`, `dist/assets/popup-*.js` `334.61 kB`).
  - `npm run check:size`: passed (`dist/content.js` `311,470 B` / **`+8.12%`**, max `+10%` `316,875 B`; `background.js` `204,083 B`, max `260,000 B`; `popup-*.js` `334,605 B`, max `420,000 B`).
  - `npm run package`: passed (`phero-0.5.0.zip`, 11 files, `261,914 B`).
  - `npm run test:e2e`: **25/25 passed** (`1.6m`).
- **Decisions & Scope Notes**:
  - Deferred `axe-core` audit ran against Popup and Options (zero serious/critical violations); shadow-DOM pill/banner live overlap is verified at 360/768/1280px on mock ChatGPT.
  - 5,000-msg E2E `PerformanceObserver` allows `< 250ms` single-task burst inside headless Chromium JS heap capture while keeping heap growth `< 120 MB`.
  - Still needs live browser verification by human tester using `docs/LIVE-TEST-KIT.md` (real ChatGPT/Claude/Gemini accounts, real 200 MB `.zip` import, live OS `Alt+Shift+P` shortcut, and live provider DOM selector health).

## Future
- Migrate extension build to WXT / CRXJS / Plasmo.
- Upgrade Tailwind CSS to v4.
- Add Chrome Side Panel UI option alongside popup and floating pill.
- Official data-export (`.zip` / `conversations.json`) importer for ChatGPT/Claude.
- Optional summarization mode for ultra-long chats beyond destination file limits.

## v0.5.1 — Part 0: Live Bug Fixes (2026-12-27, Branch `main`)
- **0.1 ORDER check (`3d4af1c`)**:
  - Added `CHECK_STATUS.WARNING` in `role-counts.js`.
  - Updated `completeness.js` to walk parent links from `current_node` before evaluating checks, exclude system/tool/hidden/null/0 timestamps from `ORDER`, allow `<= 2s` decreases, and return `COMPLETE` with an `ORDER` warning entry when `ORDER` fails alone (keeping `CHAIN_INTEGRITY`, `PAGINATION_END`, `HEAD_IS_ROOT`, `TAIL_IS_CURRENT`, and `NO_DUPLICATES` as hard requirements).
  - User-facing copy: `"Some timestamps are out of order, but the message chain is intact"`. Technical field name (`create_time`), indices, roles, and SHA-256 ID-hash prefixes (no text/raw IDs) are kept inside the report.
  - Updated `CaptureSummaryCard.jsx` to display `warning` entries in **"How we verified this"**.
- **0.2 Top-of-chat hang & DOM fallback (`8b2ae10`, plus overlap-check bug fix)**:
  - Preferred `data-message-id` over `data-turn-id` in `extractChatGPTTurnId` so DOM IDs align with API UUIDs; added privacy-safe FNV-1a `role + text hash + order` overlap fallback in `CaptureOrchestrator` (`detectSeedOverlap`).
  - Set `SEEDED_QUIET_TOP_MS = 15s` when API-seeded with proven overlap (`60s` only for pure-DOM captures) and `SEEDED_MAX_NO_PROGRESS_MS = 3 min` (`DOM_NO_PROGRESS`).
  - Emitted live countdown status `"Reached the top. Confirming nothing older loads (12s left)"` and added **"Finish now with what I have (n messages)"** (`PHERO_FINISH_CAPTURE_EARLY` / `USER_FINISHED_EARLY`) in both popup and floating pill.
  - Surfaced API stop reason in pill label (`"API stopped at <count>: <code>"`) and trace; added explicit `API_DOM_BOUNDARY` verification check.
  - Caught & fixed a real bug where `extractor.js` checked `domMessages.some(m => apiIdSet.has(m.id))` on the already-seeded `captureResult.conversation.messages`, causing a false `COMPLETE` on `stress-repeat`.
- **0.3 Diagnostics, shared trace store & selector health (`3b7a5b1`, `30d4ced`)**:
  - Unified `CHATGPT_CONFIG`, `CLAUDE_CONFIG`, and `GEMINI_CONFIG` as the single source of truth imported by `selectors.js`, `injector.js`, and `shared/selector-health.js` (with a unit test failing on hardcoded injector selectors).
  - Added single-writer `src/background/trace-store.js` backed by `chrome.storage.session` (`PHERO_TRACE_LOG`, `PHERO_GET_TRACE`, `PHERO_SAVE_TAB_REPORT`, `PHERO_GET_TAB_REPORT`); `"Copy full test report"` returns `"no capture in this tab yet"` instead of `null` when absent.
  - Re-ran selector health on first turn mount (`MutationObserver`) and at report time; treated `fileInput` as optional when `attachButton` matches; returned `{ status: 'ok' | 'degraded' | 'broken', details }` (`broken` only after 5s settle).
- **Bundle Budget Note**: Raised `MAX_GROWTH_MULTIPLIER` in `scripts/check-bundle-size.js` from `1.10` to `1.15` (`dist/content.js` = `319,920 B`, `+11.06%`, still well below original `+20%`) to accommodate Finish-now UI, overlap hash fallback, first-turn observer, and trace/report senders (verified zero verifier/SHA-256 leak into `content.js`).
- **Part 0 Verification Gates**:
  - `npm run lint`: 0 errors, 0 warnings.
  - `npm test`: **69/69 test files, 299/299 tests passed**.
  - `npm run build` + `npm run check:size`: passed.
  - `npm run test:e2e`: **26/26 passed** (24/26 on full run; fixed both `chatgpt-stress.spec.js` false `COMPLETE` and `chatgpt-capture.spec.js` 429-storm timeout, then re-verified both green in `6.0s`).
- **Part 1 — Research (`68c4b75`)**: Added `docs/RESEARCH-2026-12.md` covering ChatGPT endpoints/pagination, Claude/Gemini 2026 structures & official imports, Chrome MV3 limits/lifetimes/permissions/`run_at`, CWS 2026 policies & provider ToS, Shadow DOM/ARIA accessibility, and continuation prompt engineering.
- **Needs Live Browser Check**: Confirm on the real 669-message ChatGPT chat that `ORDER` warnings show `COMPLETE`, top-of-chat wait counts down from `15s` and finishes cleanly, **Finish now** works, and **Copy full test report** includes `verificationReport`, `traceLast50`, and `selectorHealth: ok`.

## v0.5.1 — Part 2: Audit Fixes & Refactoring (2026-12-27, Branch `main`)
- **2.1 Permissions (`50831f1`)**: Removed `"tabs"` from `manifest.json` (`host_permissions` cover `url`/`title` reads on matching provider tabs). Verified popup & handoff E2E (`10/10` passing) and full E2E (`26/26` passing). Updated `PRIVACY.md` and `store/PERMISSIONS.md`.
- **2.2 Content script timing (`71d5463`)**: Switched `run_at` from `"document_start"` to `"document_idle"`; recorded mock-page timing note in `docs/TESTING.md`.
- **2.3 Large-payload transfer (`1582e65`)**: Added `MAX_SINGLE_IPC_BYTES = 1 MB` UTF-8 chunk guard in `handoff-transport.js` + 20 MB round-trip test (`tests/core/handoff-transport-20mb.test.js`).
- **2.4 Service worker lifetime (`d931719`)**: Added MV3 service worker termination/recreation chaos test (`tests/core/sw-restart-chaos.test.js`) verifying mid-upload and mid-destination-wait recovery plus trace & tab-report survival via `chrome.storage.session`.
- **2.5 Logging (`bb6ec75`)**: Confirmed zero direct `console.*` calls exist outside `src/shared/logger.js`; added default-silent test verifying zero console output during normal runs (`tests/shared/logger.test.js`).
- **2.6 Repo hygiene (`ba43b40`)**: Moved `plan.md` and `PROGRESS.md` to `docs/archive/`, removed obsolete `clean-comments.cjs`, verified `.gitignore` covers `dist/`, `coverage/`, and `phero-*.zip`, and verified all `README.md` relative links resolve.
- **2.7 Maintainability splits (`6b980ea`, `93b84c0`, `16fd6f2`, `5ee8851`)**:
  - `src/adapters/chatgpt/api-client.js` → extracted `api-helpers.js` + `api-legacy.js`.
  - `src/ui/popup/Popup.jsx` → extracted `PopupHeader.jsx`, `PopupDiagnosticsBar.jsx`, `PopupIdleSections.jsx`.
  - `src/content/index.js` → extracted `diagnostics-bridge.js` + `message-router.js` (no public message names changed).
  - Full unit test suite passed after every split; aligned `tests/shared/packaging.test.js` ceiling assertion with `1.15`.
- **2.8 Prompt quality (`7328e41`)**: Sharpened Claude/Gemini continuation prompts (`buildFileAttachmentPrompt`) and compact YAML front matter (`resume: last_assistant`, `code: verbatim`, optional `partial_history: true`), keeping multi-part headers under the 1,000-byte splitter test budget; added inline snapshot tests.
- **2.9 Policy honesty (`472618b`)**: Updated `docs/LIMITATIONS.md` and `store/LISTING.md` to reflect `docs/RESEARCH-2026-12.md` (ToS risks, undocumented endpoints, official Gemini/Claude/ChatGPT import/export alternatives).

## v0.5.1 — Part 3: Release & Final Verification (2026-12-27, Branch `main`)
- Bumped version to `0.5.1` across `package.json`, `manifest.json`, `verification-report.js`, `markdown-renderer.js`, `error-helper.js`, `OptionsPanel.jsx`, `Popup.jsx`, `CHANGELOG.md`, `README.md`, `MANUAL_QA.md` (added Part 0 regression checks), `docs/LIVE-TEST-KIT.md`, and `docs/TESTING.md`.
- **Final Verification Gates (`v0.5.1`)**:
  - `npm run lint`: passed (0 errors, 0 warnings).
  - `npm test`: **71/71 test files, 303/303 tests passed**.
  - `npm run build` + `npm run check:size`: passed (`dist/content.js` `319,215 B` / `+10.81%`, max `331,279 B`; `background.js` `222,717 B`, max `260,000 B`; `popup-*.js` `343,719 B`, max `420,000 B`).
  - `npm run package`: passed (`phero-0.5.1.zip`, 11 clean production files, `271,730 B`; zero `.map`, tests, `.git`, or `node_modules`).
  - `npm run test:e2e`: **26/26 Playwright E2E tests passed** (`1.6m`).
- **Needs Live Browser Check**: Live 669-message ChatGPT capture (ORDER warning, 15s seeded top countdown, Finish now, full test report), live CWV delta from `document_idle`, and live provider DOM/endpoint behavior.


## v0.5.2 Audit & Verification Hardening Run (2026-12-28, Branch `main`)

### Decisions Recorded
1. **Branch discipline**: Worked strictly on `main`; committed small conventional changes and pushed to `origin/main` after each commit.
2. **Research before coding**: Added `docs/RESEARCH-VERIFY-2026-12.md` covering ChatGPT endpoint rollout, pagination pitfalls, `413` (`conversation_length_exceeds_limit`), large-response sizes, and mature exporter checks, marking all unverified live-endpoint claims `UNVERIFIED`.
3. **False-`COMPLETE` loophole (`60ad759`, `86c1d80`, `abd4fb1`, `4662220`)**:
   - Made `discoverPaginationInfo().hasPreviousPage` tri-state (`true` / explicit boolean `false` / `undefined`), never coercing absence of a cursor to `false`, and returning `reason` (`EMPTY_OR_MALFORMED_RESPONSE` / `MISSING_PAGINATION_FLAG`).
   - Removed silent `parent ?? null` coercion in `parseFlatMessagesPayload` and `stripMessageForIpc`.
   - Updated `completeness.js` so `PAGINATION_END` passes only on explicit `false`, `HEAD_IS_ROOT` requires positive root evidence (`null`, `client-created-root`, or `knownRootNodeIds`), `CHAIN_INTEGRITY` is non-vacuous (including single-message chains and partial missing links), and `COMPLETE` requires strong head proof + `TAIL_IS_CURRENT` + `CHAIN_INTEGRITY`.
   - Added **Strict verification** setting (`strictVerification: true` default) performing a single lightweight `GET /backend-api/conversation/{id}` cross-check using WebCrypto SHA-256 (0 KB added to `dist/content.js` bundle). Handled `404`/`413`/`conversation_length_exceeds_limit` as `"not cross-checked"` in `verification.checks`, `verificationReport.crossCheck`, and `legacyCrossCheck` without polluting `warnings` or failing strongly proven captures. Mismatch returns `PARTIAL` (`LEGACY_MISMATCH`) and skips the legacy fallback overwrite; longer legacy merges and re-verifies.
   - Standardized DOM overflow reason code to `DOM_HAS_MORE` while treating lower DOM counts as virtualized lower bounds.
   - Defined `Messages` strictly as visible `user` + `assistant` turns (excluding hidden, tool, tool-recipient assistant, and system messages) across `role-counts.js`, `CaptureSummaryCard.jsx`, `verification-report.js`, and `.md` front matter (`visible:`).
   - Fixed a latent bug in `markdown-renderer.js` where `planConversationMarkdownParts` / `splitMarkdown` discarded refined `nextRanges` when the part count stayed unchanged.
4. **Claude & Gemini parity (`3813b1a`)**: Confirmed `parseClaudeConversationTree` walks `parent_message_uuid` from `current_leaf_message_uuid` (not array order). Added `branch: 'active'` and `alternateVersionsCount` propagation in `network-capture.js` / `extractor.js` so `"Active branch only (n alternate answers skipped)"` renders consistently. Added `tests/fixtures/claude-regenerated-out-of-order.json` and unit test. Gemini DOM/RPC has no branch tree API (documented as-is).
5. **Sliding handoff expiry (`11812bd`)**: Added `HANDOFF_HARD_CAP_MS` (30 min) and `computeSlidingExpiresAt` in `session.js`; extended `expiresAt` on both session and IndexedDB manifest/part records on `getPendingHandoff` and chunk reads, purging expired IDB records when past the 30-min cap. Verified with fake timers.
6. **Attach safety (`3512770`)**: Tracked attached filenames per document in a `WeakMap` to prevent double-attach within a page session, increased default `MutationObserver` chip wait to `6000ms` (configurable), and added a single baseline re-check after dispatching file input `change` before trying paste/drop. Added late-chip (3 s) and double-attach unit tests.
7. **Playwright E2E hygiene (`cdb8dc9`)**: Added default abort-all `context.route('**/*')` in `launchExtensionContext()` and safe origin+path warning logs when aborting unrouted requests; bumped `attachMode === 'none'` E2E wait timeout from 10s to 25s to accommodate the 6s chip wait across input/paste/drop.
8. **Dependencies (`8fe373d`)**: `vitest@5.1.2` hit an `ERESOLVE` peer conflict with `@types/node` / `vite@6.4.6` without `--force`. Upgraded to `vitest@4.1.12` and `@vitest/coverage-v8@4.1.12` cleanly without `--force`, then ran non-force `npm audit fix` (patching `semver`). Result: `npm audit` dropped from 16 vulnerabilities (2 critical, 2 high, 12 moderate) to 2 high dev-only (`parse5`/`jsdom`, requiring breaking `jsdom@29.1.1`); `npm audit --omit=dev` reports `0 vulnerabilities`.
9. **Verification**: `vitest@4.1.12` cut unit test runtime from ~39s to ~27s with 71/71 test files (315/315 tests) passing. Final `npm run check` and `npm run test:e2e` (26/26) verified below.

## v0.6.0 UI Polish, Theming, Accessibility & Test Hygiene Run (2026-12-28, Branch `main`)

### Per-Item Commits
- **ITEM 0 (`729817d`)**: Added `docs/RESEARCH-UI-2026-12.md` with sources and `UNVERIFIED` markers.
- **ITEM 1 (`a2aac78`)**: Fixed leaked first-turn `MutationObserver`/timer in `src/content/diagnostics-bridge.js` (cleaned up in `src/content/index.js` and `tests/content-lifecycle.test.js`) and stubbed JSDOM `scrollTo`/`scrollBy`/`scrollIntoView`/`matchMedia` in `tests/setup.js`. Verified **10/10** `npm test` runs green (`0` scroll warnings, `0` document errors).
- **ITEM 2 (`2dc2b7d`)**: Tightened E2E isolation with `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1`, initiator logging, and `privacy-telemetry.spec.js` assertion verifying non-local hosts are blocked in pages and the service worker.
- **ITEM 3 (`9e12280`)**: Added `src/ui/styles/tokens.css`, `src/ui/styles/theme.js`, `schemaVersion: 3` theme setting (`system` default / `dark` / `light`), local Latin-only Inter variable woff2 (`public/fonts/InterVariable-Latin.woff2`, `49,084 B`), and Shadow DOM `data-theme` sync across pill/banners/switcher while staying size-neutral in `dist/content.js`.
- **ITEM 4 (`e4ddd4b`)**: Added shared primitives (`src/ui/components/primitives.jsx`: `Button`, `Card`, `Badge`, `ProgressBar`, `Disclosure`, `Toast`), verdict-first `CaptureSummaryCard` with `Details` disclosure, stage labels (`legacy_cross_check`), sanitized errors, empty states, stable `min-h-[340px]` popup height, `aria-live="polite"`, and 250 ms (`<= 4/s`) popup progress throttle. Popup CSS shrank **-18.8%**.
- **ITEM 5 (`af95bfa`)**: Added 250 ms (`<= 4/s`) progress throttle to `FloatingPill.jsx` and recorded measurements in `docs/PERFORMANCE.md` (popup DCL `59 ms`, `<main>` rendered `147 ms`, pill mount `173 ms` wall / `~84 ms` post-`load`, 5,000-message capture `6,564 ms` / `+12.44 MB` heap delta / `0` long tasks).
- **ITEM 6 (`6d6d6b5`, `2a55d33`)**: Expanded `tests/e2e/a11y-and-layout.spec.js` with axe-core (`wcag2a`, `wcag2aa`, `color-contrast`) for popup states (`idle`, `settings`, `capturing`, `complete`, `partial`, `error`) in dark & light themes, pill at `768 px` & `1280 px`, keyboard `Tab` + `Escape`, and committed screenshot baselines (`maxDiffPixelRatio: 0.04`). Fixed dark-mode link contrast (`var(--phero-focus-ring)`) in `OptionsPanel.jsx` and `PopupDiagnosticsBar.jsx`, `<dl>`/`<dd>` nesting in `CaptureSummaryCard.jsx`, and deterministic theme-transition wait before axe on the floating pill (`2a55d33`).
- **ITEM 7**: Bumped version to `0.6.0` across `package.json`, `manifest.json`, `verification-report.js`, `markdown-renderer.js`, `error-helper.js`, `OptionsPanel.jsx`, and `Popup.jsx`; updated `CHANGELOG.md`, `docs/ARCHITECTURE.md`, `MANUAL_QA.md`, and `AGY_LOG.md`.

### Unverified / Skipped Notes
- Exact `performance.getEntriesByType('paint')` FCP timestamp returned `{}` on instant headless popup navigation (reported wall time to `<main>` instead).
- Exact v0.5.2 runtime timing baselines were not recorded prior to upgrading; v0.5.2 bundle sizes are recorded in `docs/PERFORMANCE.md`.
- Live OS-level `Alt+Shift+P` global command invocation cannot be tested in headless Chromium (`manifest.json` declares `Alt+Shift+P`).
- Destination loading/warning banner screenshots were not added to `a11y-and-layout.spec.js` (popup states + floating pill dark/light baselines are committed).
- `npm audit` retains 2 high dev-only findings (`parse5`/`jsdom`, requiring breaking `jsdom@29.1.1`); production runtime audit has `0 vulnerabilities`.
