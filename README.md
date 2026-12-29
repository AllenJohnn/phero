# PHERO — Carry the conversation forward

[![CI](https://github.com/AllenJohnn/phero/actions/workflows/ci.yml/badge.svg)](https://github.com/AllenJohnn/phero/actions/workflows/ci.yml)

PHERO is a Chrome Manifest V3 extension that captures AI conversations from **ChatGPT**, **Claude**, or **Gemini**, converts them into clean Markdown (`.md`), and transfers them into another provider's composer—attaching `.md` files for full-fidelity context (or pasting inline for short chats) without ever auto-sending.

## How to Verify

```bash
npm ci              # Clean install
npm run check:all   # ESLint + Vitest + production build + bundle-size gate + npm audit --omit=dev
npm run coverage    # Vitest with V8 coverage threshold gate (lines >= 79%)
npm run test:e2e    # Playwright MV3 extension E2E suite (use xvfb-run on Linux)
```

## What It Does

- **Six-direction handoff**: ChatGPT ↔ Claude ↔ Gemini via the toolbar popup (`Alt+Shift+P`) or the in-page floating pill.
- **Proven completeness & role filtering**:
  - Every ChatGPT capture runs independent checks (`PAGINATION_END`, `HEAD_IS_ROOT`, `TAIL_IS_CURRENT`, `CHAIN_INTEGRITY`, `NO_DUPLICATES`, `CURSOR_PROGRESS`, `COUNT_CONSISTENCY`, plus `ORDER` warnings when timestamps skew while the chain is intact), computes per-role counts (`user`, `assistant`, `system`, `tool`, `hidden`, `other`), and produces a SHA-256 **Verification report** (zero raw IDs or text).
  - **Roles included in handoff `.md`**: By default, **user + assistant** visible turns (and user-provided system instructions where present) are included in the exported `.md`; `tool` and `system` messages are excluded from the text body but counted. Toggle **Include tool and system messages** in Settings to include them.
  - Branched/regenerated conversations export the active branch and display `Active branch only (n alternate answers skipped)`.
  - Compare any capture against an official ChatGPT export with `npm run verify:export -- <conversations.json|export.zip> <conversationId-or-title> <phero-verification-report.json>`. See [docs/VERIFY-COMPLETENESS.md](./docs/VERIFY-COMPLETENESS.md), [docs/EVALUATION.md](./docs/EVALUATION.md), and [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md).
- **Complete history capture**:
  - **ChatGPT**: Same-origin paginated API (`/backend-api/conversations/{id}`) with self-adapting cursor discovery (`before`, `cursor`, `page_token`, `offset`, URL links, cached per browser), legacy `/backend-api/conversation/{id}` fallback, and condition-based DOM scroll fallback (merging by message ID when API paging cannot resolve older pages).
  - **Claude**: Same-origin `/api/organizations` (with multi-org personal/team fallback) and tree endpoint (`?tree=True&rendering_mode=messages&render_all_tools=true`), reporting exported branch index and alternate branch counts, with DOM fallback.
  - **Gemini**: DOM capture supporting `infinite-scroller`, `conversation-turn` custom elements, and load-more controls, plus an opt-in **"Use experimental Gemini data capture"** toggle (`batchexecute` RPC with automatic DOM fallback).
- **Large & very large chats**:
  - Streams multi-part `.md` files (`1.5 MB` default per part, with Table of Contents and ordered part prompt) via chunked IndexedDB (`<= 512 KB` IPC chunks) so even 40 MB chats stay memory-light.
  - When a chat exceeds the configurable threshold (default `8 MB` or `6 parts`), warns in the summary card and offers **"Send all parts"** or **"Send recent N messages + outline of older ones"** (built 100% locally: first 160 chars per older user turn, code block languages/line counts, and file names).
- **Local export & diagnostics**: Side-by-side **Download .md** and **Export JSON**, collapsed **Selector health** check (`PASS`/`FAIL` per selector group), non-sensitive **Copy diagnostic info**, **Copy full test report** (hashed URLs, `?phero_debug=1` / Verbose diagnostics toggle), and live-testing checklist in [docs/LIVE-TEST-KIT.md](./docs/LIVE-TEST-KIT.md).
- **Full-fidelity Markdown & minimal permissions**: Streams multi-part `.md` files with compact YAML front matter (`resume: last_assistant`, `code: verbatim`), dynamic code fences, and a Table of Contents; requests only `storage`, `scripting`, and explicit host permissions for ChatGPT, Claude, and Gemini (`tabs` and `cookies` are not requested). Runs content scripts at `document_idle`.

## Install

```bash
git clone https://github.com/AllenJohnn/phero.git
cd phero
npm ci
npm run build
```

1. Open `chrome://extensions` in Chrome or Chromium.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `dist/` folder.

To produce a distributable ZIP (`phero-<version>.zip`), run `npm run package`.

## How Handoff Works

1. **API-first capture**: When on ChatGPT or Claude (or Gemini when the experimental RPC option is enabled), PHERO performs a same-origin `fetch(..., { credentials: 'include' })` from the active tab's content script. No cookies or tokens are sent anywhere else or persisted to logs.
2. **Condition-based DOM fallback**: If the API is unavailable, logged out, or returns an unresolved pagination cursor, PHERO uses `CaptureOrchestrator` to scroll toward the start of the thread, hydrate virtualized shells, click load-earlier buttons, wait on DOM/height/spinner conditions via `MutationObserver`, verify beginning markers or quiet-top proof, and restore original scroll position and focus.
3. **Markdown packaging & delivery**:
   - Chats are streamed into `.md` parts with safe dynamic backtick fences, optional thinking/tool fenced blocks (off by default), and a Table of Contents on multi-part files.
   - Parts are streamed in `<= 512 KB` chunks to background IndexedDB, while `chrome.storage.session` stores only lightweight metadata keyed by the newly opened destination `tabId`.
   - On the destination tab, `InjectionCoordinator` attaches the `.md` files (via file `<input>`, clipboard paste, drag-and-drop, or a download fallback with instructions), inserts the short continuation prompt with part order, clears IndexedDB/session state immediately, and leaves you in full control before pressing Send.

## Privacy Statement

All processing runs **100% locally inside your browser**. Nothing leaves your browser except the same-origin requests your browser already makes to `chatgpt.com`, `chat.openai.com`, `claude.ai`, and `gemini.google.com`. PHERO has no backend server, no analytics, no telemetry, and never logs tokens, cookies, or message text. See [PRIVACY.md](./PRIVACY.md) and [SECURITY.md](./SECURITY.md).

## Known Limits

- **Live provider UI/API drift**: ChatGPT, Claude, and Gemini update their DOM markup and internal endpoints without notice. Use the popup's **Selector health** check and `scripts/sanitize-sample.js` to diagnose and build sanitized fixtures when selectors or envelopes change.
- **Gemini RPC (`hNvQHb`)**: Experimental and disabled by default; relies on undocumented `batchexecute` framing and falls back to DOM capture on any mismatch.
- **Destination upload limits**: Individual AI providers enforce their own maximum file count and file-size limits per prompt. For chats above `8 MB` or `6 parts`, PHERO recommends the local outline option or manual attachment.
- **Media binaries**: Uploaded images and file attachments are preserved by name/alt label (`[Image: ...]`, `[File: ...]`); binary file contents are not re-uploaded automatically.
- **Active branch only**: Branched ChatGPT/Claude conversations export the active branch; PHERO reports how many alternate branches exist in the tree.

## Troubleshooting by Symptom

| Symptom | Likely Cause | What to Do |
| --- | --- | --- |
| Floating pill says **Reload this tab** | Extension was reloaded or updated while the tab was open (`chrome.runtime.id` invalidated) | Click **Reload this tab** (or press `F5`), then retry. |
| Capture reports **PARTIAL** | Session logged out (`401`/`403`), rate limit (`429`), pagination cap, or virtualized DOM lacked beginning proof | Sign in and refresh if logged out; wait and retry if rate-limited; inspect warnings or click **Send anyway** / **Download .md**. |
| Error: **Conversation changed mid-capture** | SPA navigation changed the active ChatGPT `/c/<id>` while capture was running | Stay on the target conversation until capture finishes and retry. |
| `.md` file did not auto-attach on destination | Destination changed its file `<input>` / dropzone selectors | Open **Selector health** in the popup to check `file input` and `composer`; attach the downloaded `.md` manually and press Send. |
| **Selector health** shows `FAIL` | Provider DOM selectors updated | Copy diagnostic info (or run `npm run dev` and **Record sample**) to update the provider's `selectors.js`. |
| **Browser storage quota full** | Large chat exceeded extension IndexedDB quota | Use **Send recent N messages + outline of older ones** or click **Download .md** and attach manually. |

## Development Commands

```bash
npm run dev         # Vite watch build (development mode; enables dev-only Record sample)
npm run build       # Production Vite build into dist/
npm test            # Run Vitest unit & component test suite
npm run test:watch  # Watch mode Vitest
npm run test:e2e    # Run Playwright MV3 extension E2E tests against mock providers
npm run lint        # Run ESLint flat config checks (no-unused-vars, no-undef, eqeqeq)
npm run check:size  # Verify dist/content.js stays within +20% of baseline size
npm run check       # Run lint + unit tests + build + bundle-size gate
npm run demo        # Start local mock provider server (300-msg demo chat, no accounts)
npm run eval        # Run automated capture evaluation matrix (supports --quick / --write)
npm run package     # Production build + create phero-<version>.zip from dist/
npm run verify:export -- <export.zip|conversations.json> "<id-or-title>" report.json  # Verify capture against official export
```

## Architecture

```text
scripts/
├── check-bundle-size.js      # CI guard failing if dist/content.js grows > 20%
├── generate-icons.js         # Extension PNG icon generator
├── package-extension.js      # Dependency-free Node ZIP packager (dist/ -> phero-<version>.zip)
└── sanitize-sample.js        # CLI JSON sanitizer stripping strings, tokens, and headers

src/
├── adapters/
│   ├── chatgpt/              # API client, adaptive pagination, backoff, parsers, validator, DOM capture, injector, selectors
│   ├── claude/               # Multi-org API client, tree/branch parser, DOM capture, injector, selectors
│   ├── gemini/               # Experimental batchexecute RPC parser, infinite-scroller DOM capture, injector, selectors
│   └── registry.js           # Provider registry
├── background/
│   ├── handoff-manager.js    # Tab-keyed pending handoffs, chunked IDB coordination, 5-min TTL & startup purge
│   └── index.js              # MV3 service worker message router
├── content/
│   ├── handoff-launcher.js   # Streaming preview, local outline integration, chunked upload, .md/.json download
│   ├── index.js              # Content lifecycle, orphan detection, SPA nav abort, message handlers
│   └── injection-coordinator.js # Destination attachment + prompt injection + verification + fallback banner
├── core/
│   ├── capture/              # Result contract, DOM orchestrator, scroll/wait helpers, deduplication
│   ├── context/              # Streaming markdown renderer/TOC splitter, local outline builder, prompt builder, budget
│   └── storage/              # Chunked IndexedDB store, chunk transport, session metadata, settings
├── shared/                   # Composer/DOM/file-attach utils, token-redacted logger, sample sanitizer, selector health
└── ui/
    ├── components/           # Reusable React ErrorBoundary with diagnostic copy fallback
    ├── floating-action/      # Shadow DOM FloatingPill + QuickSwitcher
    ├── icons/                # Inline SVG icons
    ├── popup/                # Popup UI, progress panel, summary card, options drawer, error helper
    └── styles/               # Tailwind CSS & reduced-motion accessibility rules
```

## License

MIT — see [LICENSE](./LICENSE).
