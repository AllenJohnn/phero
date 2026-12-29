# MANUAL QA Checklist — PHERO (v0.7.0)

Run `npm run build` and load `dist/` as an unpacked extension in `chrome://extensions` (Developer mode enabled).

### v0.7.0 Additions
- Verify lazy adapter chunks (`dist/chunks/adapter-*.js`) load cleanly on `chatgpt.com`, `claude.ai`, and `gemini.google.com`.
- Run `npm run eval -- --md <export.md> --entities "term1,term2"` and complete the live Claude/Gemini table in `docs/EVALUATION.md`.

---

## 1. ChatGPT Long Conversation Capture & Self-Adapting Paging (Task 1)

### 1.1 Long ChatGPT Chat (First Message Verification)
1. Open an existing ChatGPT conversation with 100+ messages where you know a **unique sentinel word** in the **very first user message**.
2. Open PHERO popup (`Ctrl+Shift+H` or toolbar icon) or click the Floating Pill.
3. Click **Export JSON** or **Download .md** (or inspect the Summary Card before sending).
4. **Expected**:
   - Capture method reports `API` (unless API failed and fell back to `DOM`).
   - Completeness reports `COMPLETE` (not `PARTIAL` or `UNKNOWN`).
   - Total message count matches the full conversation.
   - Searching the downloaded `.md` / `.json` finds the **exact unique sentinel word** in Message #1 (`## 1. User`).
   - Message order from #1 to final message matches the thread, including repeated messages like `"continue"`.

### 1.2 Logged-Out / Expired Session Behavior
1. Open ChatGPT in an incognito profile or clear cookies/session for `chatgpt.com` (or test while logged out).
2. Trigger PHERO capture on a visible thread.
3. **Expected**:
   - API auth fails cleanly without hanging or leaking tokens in console.
   - UI shows a clear, actionable message (e.g., "You may be logged out; falling back to DOM capture" or error instructions).
   - If DOM turns are visible, DOM fallback runs and captures visible turns; completeness is reported accurately (`COMPLETE` only if beginning is proven, otherwise `PARTIAL`).

### 1.3 Self-Adapting Paging & Cursor Unresolved Fallback
1. In DevTools Network/Console (or against a mock/staging endpoint with renamed cursor key or different paging parameter):
   - Observe PHERO probing `before` → `cursor` → `page_token` → `offset` (or following a `links.previous` URL) and caching the working parameter name in `chrome.storage.local` (`phero_chatgpt_cursor_param`).
2. If an API returns repeated pages or `has_previous_page: true` without a cursor:
   - **Expected**: API capture stops cleanly with `PARTIAL` (`cursor_unresolved`), falls back to the DOM scroll engine for older turns, merges API and DOM messages by message ID without duplicates, and keeps API-rich blocks on overlapping turns.

---

### 1.4 Live Completeness Checks (100, 500, and 1,000+ Message Chats)
1. Test three real ChatGPT conversations: ~100 messages, ~500 messages, and 1,000+ messages.
2. For each chat, capture in PHERO, expand **How we verified this**, confirm every check (`PAGINATION_END`, `HEAD_IS_ROOT`, `TAIL_IS_CURRENT`, `CHAIN_INTEGRITY`, `NO_DUPLICATES`, `ORDER`) reports `pass`, and click **Copy verification report**.
3. Export your official ChatGPT data (**Settings → Data controls → Export data**) and run:
   ```bash
   npm run verify:export -- <export.zip> "<conversation-id-or-title>" phero-verification-report.json
   ```
4. Record `PASS`/`FAIL`, `firstMismatchIndex`, alternate answers skipped, and top/bottom spot-check results in [docs/EVALUATION.md](./docs/EVALUATION.md).

---

### 1.5 Import/Export, Demo Mode, Recent Captures & Clear All Data (v0.4.0)
1. **Demo mode**: Run `npm run demo` and open `http://127.0.0.1:4173` — verify mock ChatGPT (300 msgs), Claude, and Gemini pages load with zero accounts.
2. **Import conversation**: Open popup → click **Import conversation (.md / .json / .zip)** → select a PHERO `.md`, `.json`, ChatGPT `conversations.json`/`.zip`, or Claude export → confirm searchable list (title, date, message count) and handoff preview (**What gets sent** with estimated tokens).
3. **Recent captures & Last handoff**: After capturing and handing off, reopen popup and verify **Last handoff** and **Recent captures** list only metadata (no message text) and clear cleanly.
4. **Settings Export/Import & Clear All**: In Settings → Diagnostics, test **Export settings**, **Import settings**, **Reset to defaults**, and **Clear all PHERO data now**.
5. **Claude & Gemini verification**: Capture on Claude and Gemini and confirm `COMPLETE` / `PARTIAL` / `UNKNOWN` badges and expandable **How we verified this** checks display accurately without claiming `COMPLETE` without proof.

---

## 2. Diagnostics, Selector Health & Sanitized Sample Recording (Task 2)

### 2.1 Copy Diagnostic Info (Popup)
1. Open PHERO popup on any ChatGPT, Claude, or Gemini tab (even without triggering an error).
2. Click **Copy diagnostic info** at the bottom of the popup and paste into a text editor.
3. **Expected**:
   - Clipboard contains valid JSON with `extensionVersion`, `sourceProvider`, `completeness`, `captureMethod`, `messageCount`, `selectorHealth` (if run), and `timestamp`.
   - Zero message text, cookies, or auth tokens appear anywhere in the pasted JSON.

### 2.2 Selector Health Check (Popup)
1. Open PHERO popup on an active provider tab.
2. Expand the collapsed **▸ Selector health** section.
3. **Expected**:
   - Expands to show plain pass/fail lines for `composer`, `file input`, `turn containers`, and `scroll container` (e.g. `PASS composer (1)` or `FAIL file input (0 matches)`).
   - Clicking **Re-check** refreshes the lines.

### 2.3 Dev-Only Record Sample & CLI Sanitizer
1. Build in development mode (`npm run dev`), load `dist/`, capture a conversation, open the popup, and click **Record sample**.
2. Also test `node scripts/sanitize-sample.js <raw.json> <sanitized.json>` on a sample JSON containing strings, IDs, and fake `accessToken`/`headers`.
3. **Expected**:
   - In production builds (`npm run build`), the **Record sample** button is absent from the popup UI.
   - In dev builds and CLI output, every string value is replaced with `"<str:N>"`, IDs are hashed (`"id:<8-hex>"`), tokens/headers/cookies are dropped, and zero original message text survives.

---

## 3. Gemini DOM Capture & Experimental Data Capture Toggle (Task 3)

### 3.1 Gemini Infinite-Scroller & `conversation-turn` DOM Capture
1. Open a multi-turn Gemini conversation (`gemini.google.com/app/<id>`) containing code blocks, tables, and multiple turns.
2. Ensure **Use experimental Gemini data capture** is **OFF** (default) in Settings.
3. Capture via PHERO and export `.md`.
4. **Expected**:
   - Network tab shows **no** `batchexecute` RPC request sent by PHERO.
   - All `conversation-turn` elements (including turns wrapping both `user-query` and `model-response`) are captured in chronological order; load-more / infinite-scroller waits cleanly.
   - `COMPLETE` is reported only when beginning proof (`greeting`, `conversation-title`, or quiet-top completion) is verified; otherwise `PARTIAL`.

### 3.2 Experimental Gemini Data Capture Toggle
1. Open Settings (gear icon) in the popup.
2. Verify **Use experimental Gemini data capture** has a visible **`experimental`** badge and is unchecked by default.
3. Enable the toggle and trigger capture on a Gemini thread.
4. **Expected**:
   - Attempts `batchexecute` (`hNvQHb` with `SNlM0e`); if the RPC fails, returns HTTP error, or returns truncated/malformed chunks with zero parsed messages, automatically falls back to DOM capture without failing the handoff.

---

## 4. Claude Hardening: Multi-Org, Branches & Thinking/Tools (Task 4)

### 4.1 Multiple Organizations & Auth/Rate-Limit Handling
1. On an account with both a Personal and Team/Enterprise org on `claude.ai`, open a conversation belonging to the non-default org and capture with PHERO.
2. **Expected**:
   - Automatically tries the next org in `/api/organizations` when the first returns `403`/`404` and remembers the working org.
   - Surfaces actionable error guidance on `401`/`403` across all orgs or persistent `429`.

### 4.2 Branched Conversations & Thinking/Tool Toggles
1. Open a Claude conversation with regenerated/edited branches and tool calls / thinking blocks.
2. Capture with **Include thinking & tool outputs** **OFF** (default), then repeat with it **ON**.
3. **Expected**:
   - Summary card and `.md` header show which branch was exported and how many alternates exist (e.g., `Branch 2/3 (2 alternates)`).
   - When toggle is **OFF**, both `thinking` and `tool_use`/`tool_result` blocks are omitted.
   - When toggle is **ON**, thinking blocks are included and `tool_use`/`tool_result` blocks render as fenced code blocks (` ```tool_use ` / ` ```tool_result `) in the exported `.md`.

---

## 5. `.md` Attachment Handoff & Very Large Chats (Task 5)

### 5.1 Multi-Part `.md` Attachment & Tab Isolation
1. Transfer a large conversation (> 60,000 chars or > 1.5 MB) from ChatGPT to Claude or Gemini.
2. While the new tab loads, manually open a second tab on the same destination site.
3. **Expected**:
   - Multi-part `.md` files include `## Table of Contents` at the top listing parts and message ranges.
   - Short prompt explicitly lists the part order (`Part order (N parts): 1. ... 2. ...`).
   - Only the PHERO-opened tab receives the files and prompt; the unrelated tab remains untouched; reloading the tab does not re-inject.
   - PHERO **never** auto-clicks Send.

### 5.2 Very Large Chat Warning & Local Outline Mode (> 8 MB or > 6 Parts)
1. Capture a very large chat exceeding `8 MB` (or `6 parts`) — or lower the Settings **Large chat warning threshold** to `4 MB` for testing.
2. **Expected**:
   - Summary card displays the **Very large chat** warning with two choices:
     - **Send all parts**
     - **Send recent N messages + outline of older ones**
   - Choosing **Send recent N messages + outline of older ones** builds the outline locally (zero network calls) containing the first 160 chars of older user messages, code block languages/line counts, and file names, plus the recent N messages verbatim.

---

## 6. Resilience: Orphaned Tabs, Error Boundaries, Cancellation & SPA Nav (Task 6)

### 6.1 Orphaned Content Script After Extension Update
1. Open a ChatGPT/Claude/Gemini tab where PHERO's floating pill is visible.
2. Go to `chrome://extensions` and click **Reload** on the PHERO extension.
3. Return to the open provider tab without refreshing it and wait ~1–2 seconds (or click the pill).
4. **Expected**:
   - Content script detects `chrome.runtime.id` invalidation, stops lifecycle timers/observers, and updates the pill to **Reload this tab**.
   - Clicking **Reload this tab** reloads the page cleanly.

### 6.2 Cancel & ChatGPT SPA Navigation Mid-Capture
1. Start capturing a long ChatGPT chat, then click **Cancel** in the popup or floating pill.
2. Repeat capture and mid-way through pagination/scroll click another conversation in the ChatGPT sidebar (`/c/<other-id>`).
3. **Expected**:
   - Clicking **Cancel** aborts capture/scroll/IDB transfer immediately via `AbortController`.
   - Switching conversations mid-capture aborts immediately, reports **Conversation changed mid-capture**, and never mixes messages from two conversations.

### 6.3 React Error Boundary Fallback
1. If an unexpected UI render error occurs in the popup or floating pill:
2. **Expected**:
   - Renders a readable fallback card with the error message, **Copy diagnostic info**, and **Retry** instead of a blank screen.

---

## 7. v0.5.0 Drift Resilience, UX & Live-Test Kit

1. **Draggable & Collapsible Floating Pill**: Drag the pill on ChatGPT, Claude, or Gemini, reload the tab, confirm the position persists per provider. Click `–` to collapse and click the icon to expand. Confirm no overlap with composer/send at 360px, 768px, and 1280px.
2. **Max-Chars Preview & Exclude Oldest N**: Open Settings → change **Max characters per part** and verify the live 2,000,000-char part count updates. On `CaptureSummaryCard`, set **Exclude oldest messages** > 0 and verify `Sending M of T messages`.
3. **Full Test Report & `?phero_debug=1`**: Open a provider tab with `?phero_debug=1` (or enable **Verbose diagnostics**), then open **Settings → Diagnostics → Copy full test report**. Confirm JSON contains `pageHash` (never raw URL/ID), `selectorHealth`, `traceLast50`, and zero message text or tokens.
4. **Live-Test Matrix**: Follow the 11-row checklist in `docs/LIVE-TEST-KIT.md`.

---

## 8. v0.5.1 Live-Bug Regression Checks (Part 0)

1. **ORDER Timestamp Skew Warning (669-msg ChatGPT scenario)**:
   - Capture a long ChatGPT conversation that contains hidden system messages, null timestamps, or slight clock skew between turns.
   - **Expected**: Completeness badge is green **`COMPLETE`** (not `PARTIAL`) when `PAGINATION_END`, `HEAD_IS_ROOT`, `TAIL_IS_CURRENT`, `CHAIN_INTEGRITY`, and `NO_DUPLICATES` pass. Expanding **How we verified this** shows an amber `⚠ ORDER (warning)` entry with `"Some timestamps are out of order, but the message chain is intact"`; field names (`create_time`), indices, roles, and ID-hash prefixes appear only in the copied JSON report.
2. **Top-of-Chat Countdown & Finish Now (Seeded DOM Fallback)**:
   - Capture a long chat where API pagination stops early (e.g., 429 rate limit) and falls back to DOM seeded with API messages.
   - **Expected**: Floating pill shows the API stop reason (e.g., `"API stopped at 662: RATE_LIMITED"`). Once at `scrollTop === 0` with no spinner, status counts down (`"Reached the top. Confirming nothing older loads (12s left)"`) and finishes after `15s` when overlap is proven (never hanging on the 30-min cap). Clicking **Finish now with what I have (n messages)** exits cleanly as `PARTIAL` (`USER_FINISHED_EARLY`) and shows the summary badge and `API_DOM_BOUNDARY` check.
3. **Full Test Report Populated & Selector Health `ok`**:
   - On a settled ChatGPT conversation page (including pending **"Continue anyway"** or cancelled captures), open **Settings → Diagnostics → Copy full test report**.
   - **Expected**: `verificationReport` contains the latest tab capture report (or `"no capture in this tab yet"` if none has run — never `null`), `traceLast50` has `>= 8` entries after capture+handoff, and `selectorHealth.status` is `"ok"` with `composer` and `turnContainers` matched (`fileInput` marked optional when `attachButton` matches).

---

## 9. v0.5.2 Verification Hardening, Expiry & Attach Safety Checks

1. **Chat with a regenerated answer (ChatGPT & Claude)**:
   - Open a ChatGPT or Claude thread where at least one assistant answer was regenerated or a user message was edited.
   - **Expected**: Only the active branch is exported in parent-chain order; summary card shows `Active branch only (n alternate answers skipped)` and `Messages` equals visible `user` + `assistant` turns with hidden, tool, and system counts listed separately.
2. **1,000+ message chat (Strict verification & DOM lower bound)**:
   - Keep **Strict verification** ON (default) in Settings and capture a 1,000+ message ChatGPT thread.
   - **Expected**: If the legacy endpoint responds, PHERO cross-checks visible count and first/last ID hashes (`LEGACY_CROSS_CHECK: pass`, or merges and re-verifies if legacy is longer); if the legacy endpoint returns `404` or `413` (`conversation_length_exceeds_limit`), status stays `COMPLETE` only if all strong proofs pass, with `"not cross-checked"` in the verification report. If the open DOM shows more visible turns than captured, status is `PARTIAL` (`DOM_HAS_MORE`).
3. **Retry after 6 minutes (sliding TTL vs 30-minute hard cap)**:
   - Capture a conversation to handoff, wait ~4 minutes, open the destination tab (extending the sliding 5-minute TTL), then wait until ~6–7 minutes after initial capture and retry chunk retrieval / handoff.
   - **Expected**: Handoff remains available and succeeds past the original 5-minute window as long as it is read within each 5-minute window; after 30 minutes from creation, session and IndexedDB records are purged.
4. **Double-attach & late-chip check**:
   - Trigger file handoff to a slow destination tab where the attachment chip takes ~3 seconds to render after file input `change`, and confirm it attaches once via `input` (no fallback duplicate via `paste`/`drop`).
   - Re-trigger attachment for the same filename in the same tab session and verify no duplicate file chip is added.

---

## 10. v0.6.0 UI, Theming, Accessibility & Visual Polish Checks

1. **Dark, Light & System themes**:
   - Open Settings → **Theme**, switch between **System (default)**, **Dark**, and **Light**, and verify the popup and in-page floating pill/banners update immediately and persist across popup reopen.
   - Change the OS color scheme with **System** selected and confirm both popup and pill follow automatically.
2. **Keyboard-only navigation**:
   - Open the popup with `Alt+Shift+P` (or toolbar click), press `Tab` through destinations, Settings, Details disclosure, and error/progress controls; confirm a visible focus ring on every interactive control, `Escape` closes Settings, and `Finish now` / `Cancel` remain reachable during capture.
3. **Reduced motion**:
   - Enable reduced motion in OS/DevTools (`prefers-reduced-motion: reduce`), open the popup and trigger capture/hover/disclosure toggles; confirm transitions and progress shimmer stop cleanly.
4. **Responsive viewports (`768 px` and `1280 px`)**:
   - On ChatGPT, Claude, and Gemini at both `768 px` and `1280 px` widths, confirm the floating pill and destination banners stay readable, never overlap the composer/send button, and match host isolation (no broken fonts/styles from host CSS).
5. **ChatGPT-to-Claude handoff**:
   - Capture a multi-turn ChatGPT thread, verify the verdict-first summary card (`COMPLETE` / `PARTIAL` / `UNKNOWN`, counts separated, hashes inside **Details**), click **Claude**, and verify smooth progress updates (`<= 4/s`), clear stage labels, clean attachment banner, and zero automatic Send.
6. **Visual baselines reference**:
   - Committed Playwright screenshots for popup (`idle`, `settings`, `capturing`, `complete`, `partial`, `error`) and pill (dark & light) are stored in `tests/e2e/a11y-and-layout.spec.js-snapshots/`.
