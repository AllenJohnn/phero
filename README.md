# PHERO — Carry the conversation forward

[![CI](https://github.com/AllenJohnn/phero/actions/workflows/ci.yml/badge.svg)](https://github.com/AllenJohnn/phero/actions/workflows/ci.yml)

Chrome Manifest V3 extension that captures a conversation from **ChatGPT**, **Claude**, or **Gemini**, formats it as verbatim Markdown (`.md`), and hands it off to another provider's composer without ever auto-sending.

## Install

```bash
git clone https://github.com/AllenJohnn/phero.git
cd phero
npm ci
npm run build
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `dist/`.

To create a release ZIP (`phero-<version>.zip`), run `npm run package`.

## Use

1. Open a ChatGPT, Claude, or Gemini chat tab.
2. Press `Alt+Shift+P` (or click the toolbar icon or on-page **Continue in…** pill).
3. Pick the destination provider, review the summary card (`COMPLETE` / `PARTIAL` / `UNKNOWN`, message/file/token/part counts, delivery mode), optionally click **Save as .md** or expand **Details** (checks, raw counts, Deep verify, verification report).
4. Click **Continue in <destination>**. PHERO opens the tab, attaches `.md` part(s) (or pastes inline for short chats), inserts a continuation prompt, and leaves you to press Send.

To continue from a saved export instead, open **Settings → Import .md / .zip** (supports single `.md` files and multi-part `.zip` exports; non-PHERO `.md` files import as a single context block).

Everything runs **100% locally** in your browser — no backend, telemetry, or analytics. See [PRIVACY.md](./PRIVACY.md) and [SECURITY.md](./SECURITY.md).

## Limits

- **Private web endpoints**: ChatGPT, Claude, and Gemini may change API shapes or DOM selectors without notice. See [docs/LIMITATIONS.md](./docs/LIMITATIONS.md).
- **ChatGPT v2 verification**: v2 does not return `parent` links, so `HEAD_IS_ROOT` / `CHAIN_INTEGRITY` are reported as not available from that endpoint. Standard verification checks `has_previous_page === false`, `tail == current_node`, unique IDs, and page-size sum.
- **Attachments**: Images and files are represented by continuity placeholders (e.g., `[Image attached]`, `[File attached: <name>]`, `[Generated image]`, `[Code output omitted: N lines]`); binary blobs are not re-uploaded.
- **Active branch only**: Branched chats export the active branch.
- **Browser support**: Chrome and Chromium (MV3).

## Development & Verification

```bash
npm run check:all   # lint + dead-code check + unit tests + build + bundle-size gate + audit:prod
npm run test:e2e    # Playwright MV3 E2E suite (axe-core, keyboard, visual baselines)
npm run coverage    # Vitest V8 coverage report
npm run verify:export -- <export.zip|conversations.json> "<id-or-title>" report.json
```

Docs: [ARCHITECTURE](./docs/ARCHITECTURE.md) · [LIMITATIONS](./docs/LIMITATIONS.md) · [TESTING](./docs/TESTING.md) · [PERFORMANCE](./docs/PERFORMANCE.md) · [RESEARCH](./docs/RESEARCH.md) · [THREAT-MODEL](./docs/THREAT-MODEL.md) · [MANUAL_QA](./MANUAL_QA.md).

## License

MIT — see [LICENSE](./LICENSE).
