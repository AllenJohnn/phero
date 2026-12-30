# MANUAL QA Checklist — PHERO (v0.8.0)

Build with `npm run build` and load `dist/` as an unpacked extension in `chrome://extensions` (Developer mode enabled).

## 1. Core Capture & Handoff (ChatGPT / Claude / Gemini)
1. Open a multi-turn conversation (100+ messages) on ChatGPT, Claude, or Gemini.
2. Open the PHERO popup (`Alt+Shift+P` or toolbar icon) and verify:
   - Shows chat title, normalized date, status verdict (`COMPLETE` / `PARTIAL` / `UNKNOWN`) with one plain-language sentence.
   - Shows one summary line (`N messages · M files · ~Xk tokens · size (P parts)`).
   - Compact `Attach .md` / `Paste` control, primary **Continue in \<destination\>**, secondary **Save as .md**.
3. Click **Save as .md** and verify message #1, final message, chronological order, and matching front matter counts.
4. Click **Continue in \<destination\>** and verify:
   - Destination tab opens, receives the `.md` attachment(s) or pasted text, and leaves unrelated tabs untouched.
   - PHERO **never** auto-clicks Send.

## 2. Verification Details & Deep Verify (ChatGPT)
1. Expand **Details** on the summary card.
2. Confirm verification level, raw/internal record counts, per-check list, and **Copy verification report** (zero message content, tokens, or raw URLs).
3. Verify timestamp-order notes never appear as a banner — only inside **Details** when drop > 10 s or check failed.
4. Run **Deep verify** on a long ChatGPT chat and confirm it shows `"Deep check: all N messages match"` or `"n only in v2, m only in legacy"` without downgrading `COMPLETE` unless legacy has missing IDs.
5. Verify non-text turns (images, files, generated images, code output, canvas, reasoning summaries) keep continuity placeholders in `.md` output.

## 3. Floating Pill & Options
1. On a supported chat page, confirm the minimal `#phero-floating-host` pill renders without overlapping the composer at `360 px`, `768 px`, and `1280 px`, and starts the same handoff flow as the popup.
2. Open **Settings** (gear icon) and verify: Theme (`System` / `Dark` / `Light`), Default destination, Default delivery mode, Strict verification, Deep verify after capture, Large-chat threshold + Trim to most recent N messages, Diagnostics (**Selector health** + **Copy full test report**), and Reset.
3. Confirm `Tab` focus rings and `Escape` dismissal work across popup states, and both dark and light themes remain readable.

## 4. Resilience & Privacy
1. Click **Cancel** during a long capture and confirm it aborts cleanly with no stuck banner.
2. Switch conversations mid-capture (SPA nav) and confirm it aborts without mixing chats.
3. Log out or trigger a `429` / error state and confirm the single error view shows plain text + **Copy details**.
4. Reload the extension in `chrome://extensions` and confirm an already-open tab recovers cleanly when prompted to reload.
5. Verify lazy adapter chunks (`dist/chunks/adapter-*.js`) load only on their matching host and zero requests go to third-party hosts.
