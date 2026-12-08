# PHERO — Carry the conversation forward

Seamlessly continue AI conversations between ChatGPT, Claude, and Gemini with 1-click handoff.

PHERO is a Chrome MV3 extension that captures full conversations from one AI provider, exports them cleanly as Markdown (`.md`) attachments or inline context for short chats, and attaches/inserts them into the destination provider's composer without ever auto-sending.

## Features

- **1-click handoff** between ChatGPT ↔ Claude ↔ Gemini (all six directions)
- **Complete history capture**:
  - **ChatGPT**: Primary same-origin paginated API capture + legacy mapping fallback + condition-based DOM fallback supporting virtualized lists, empty shells, and `column-reverse` scrollers
  - **Claude**: Same-origin `/api/organizations` + conversation tree capture with automatic DOM fallback (no `cookies` permission required)
  - **Gemini**: Ordered DOM extraction with optional experimental `batchexecute` RPC behind settings flag
- **Large chat `.md` attachment delivery**: Full verbatim Markdown (multi-part split when needed) transported via chunked IndexedDB (`<= 512 KB` chunks) and attached automatically via file input, clipboard paste, drag-and-drop, or download fallback with instructions
- **Progress, Summary & Control**: Live capture progress with **Cancel**, completeness validation (`COMPLETE` / `PARTIAL`), delivery mode preference, side-by-side **Download .md** and **Export JSON**, and safe non-sensitive diagnostic copy

## Supported Providers

| Provider | Capture | Inject | Notes |
|----------|---------|--------|-------|
| ChatGPT  | ✅ Same-origin API + DOM fallback | ✅ Prompt + `.md` attach | Paginated `/backend-api/conversations/{id}` + virtualized DOM engine |
| Claude   | ✅ Same-origin API + DOM fallback | ✅ ProseMirror + `.md` attach | `/api/organizations` + tree parser with attachment names |
| Gemini   | ✅ DOM fallback (+ experimental RPC flag) | ✅ Quill editor + `.md` attach | Ordered blocks; `batchexecute` RPC opt-in in Settings |

## Install

```bash
git clone https://github.com/AllenJohnn/phero.git
cd phero
npm ci
npm run build
```

Then load `dist/` as an unpacked extension in `chrome://extensions` (enable Developer mode).

## Development

```bash
npm run dev         # Watch mode — rebuilds on file change
npm test            # Run Vitest unit suite
npm run test:watch  # Watch mode unit tests
npm run test:e2e    # Run Playwright extension E2E suite against mock providers
npm run build       # Production Vite build (dist/)
```

## Architecture

```text
src/
├── adapters/          # Per-provider capture, API clients, selectors, extraction, injection
│   ├── chatgpt/
│   ├── claude/
│   └── gemini/
├── background/        # MV3 service worker (tab-keyed handoffs, startup purge)
├── content/           # Content script entry, lifecycle manager, injection & handoff launchers
├── core/
│   ├── capture/       # Result contract, DOM orchestrator, scroll/wait helpers, deduplication
│   ├── context/       # Markdown renderer/splitter, prompt builder, budget partitioning
│   └── storage/       # Session metadata manager, chunked IndexedDB store, settings
├── shared/            # Logger (token-redacted, off by default), DOM/composer/attach utilities
└── ui/
    ├── floating-action/  # In-page floating pill + quick switcher
    ├── icons/            # Inline SVG icons
    ├── popup/            # Extension popup UI (progress, summary, options, error helper)
    └── styles/           # Tailwind CSS + accessibility rules
```

## License

MIT — see [LICENSE](./LICENSE).
