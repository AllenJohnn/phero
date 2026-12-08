# MANUAL QA Checklist — PHERO

Run `npm run build` and load `dist/` as an unpacked extension in `chrome://extensions` (Developer mode enabled).

---

## 1. ChatGPT Long Conversation Capture (API + DOM Fallback)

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

### 1.3 ChatGPT API Selector / Endpoint Smoke Check
If API capture stops working after a ChatGPT site update, check DevTools Network tab for:
- `GET /api/auth/session` (`accessToken` field)
- `GET /backend-api/conversations/<id>?include_has_versions=true&num_turns=100` (and legacy `/backend-api/conversation/<id>`)
- Pagination query parameter (`before` / `page_info.start_cursor` in `src/adapters/chatgpt/constants.js`).

---

## 2. `.md` File Attachment Handoff (Claude & Gemini)

### 2.1 Large ChatGPT → Claude Attach Flow
1. Capture a large ChatGPT conversation (exceeding text budget / > 60,000 chars, or with "Attach as .md file" selected).
2. Choose destination **Claude** and click **Handoff**.
3. **Expected**:
   - A new `claude.ai` tab opens.
   - The `.md` file (`phero-<title>-<date>.md`, or `part-01-of-NN` if > part limit) is attached as an attachment chip in Claude's composer.
   - The short continuation prompt ("read it completely before answering...", quoting the latest user request) is inserted in the composer.
   - PHERO **never** auto-clicks Send.
4. **If attach breaks after a site update**, check these selector lists first:
   - `src/adapters/claude/selectors.js` (file input, attach button, attachment chip, composer).

### 2.2 Large ChatGPT → Gemini Attach Flow
1. Repeat with destination **Gemini**.
2. **Expected**:
   - A new `gemini.google.com` tab opens.
   - The `.md` file(s) appear as attachment chip(s) in Gemini's composer.
   - The short continuation prompt is inserted in Gemini's Quill composer.
   - PHERO **never** auto-clicks Send.
3. **If attach breaks after a site update**, check:
   - `src/adapters/gemini/selectors.js` (file input, attach button, attachment chip, composer).

### 2.3 Download Fallback (When No Input / Paste / Drop Succeeds)
1. If a destination blocks programmatic attachment, verify PHERO triggers a normal `.md` download, shows the banner `"Attach the downloaded file, then press send"`, and inserts the short prompt.

---

## 3. Handoff Tab Isolation & Expiry

### 3.1 Wrong Tab Check
1. Trigger a handoff from ChatGPT to Claude.
2. While the new Claude tab is loading (or after it opens), manually open a **second** `claude.ai` tab in another window/tab.
3. **Expected**:
   - Only the destination tab opened by PHERO consumes and injects the handoff.
   - The second unrelated `claude.ai` tab remains untouched.

### 3.2 Expiry & Clear Check
1. Trigger a handoff, wait > 5 minutes before opening/reloading, or complete injection and refresh the destination tab.
2. **Expected**:
   - Handoff is cleared from storage and IndexedDB immediately after successful consumption, and never re-injects on reload or after 5 minutes.

---

## 4. Claude & Gemini Live Capture

### 4.1 Claude API Capture & Attachments
1. Open a long Claude conversation that includes uploaded files/attachments and code blocks.
2. Trigger capture in PHERO.
3. **Expected**:
   - Fetches via same-origin `/api/organizations` and `/api/organizations/{org}/chat_conversations/{id}?tree=True&rendering_mode=messages&render_all_tools=true` without requiring `cookies` permission.
   - Active branch only; uploaded files/attachments appear by filename in exported `.md`/JSON; DOM blocks preserve exact text/code/table order.

### 4.2 Gemini Capture & Experimental RPC Investigation
1. Open a multi-turn Gemini conversation with code blocks and tables; verify DOM fallback captures all turns in order with accurate completeness.
2. **Experimental Gemini RPC (`hNvQHb` / `batchexecute`)**:
   - Disabled by default (`experimentalGeminiRpc: false` in Options).
   - To validate/update against live Gemini, open DevTools → Network → filter `batchexecute`, open a conversation, and capture the `rpcids=hNvQHb` request payload, `SNlM0e` token location in `WIZ_global_data`, and the response JSON array indices for message role, text, code blocks, and pagination cursor.
