# PHERO — Carry the conversation forward

[![CI](https://github.com/AllenJohnn/phero/actions/workflows/ci.yml/badge.svg)](https://github.com/AllenJohnn/phero/actions/workflows/ci.yml)

Chrome Manifest V3 extension (v0.8.1) that captures a conversation from **ChatGPT**, **Claude**, or **Gemini**, formats it as verbatim Markdown (`.md`), and hands it off to another provider's composer without auto-sending. **100% local — no backend, telemetry, or analytics.**

## Supported Sites

- **ChatGPT** (`chatgpt.com`, `chat.openai.com`)
- **Claude** (`claude.ai`)
- **Gemini** (`gemini.google.com`)

## How It Works

1. Open a conversation on ChatGPT, Claude, or Gemini.
2. Press `Alt+Shift+P` (or click the toolbar icon or on-page **Continue in…** pill).
3. Review the summary card (status verdict, date range, message/file/token/part counts, delivery mode), optionally click **Save as .md** or expand **Details** (verification checks, raw counts, Deep verify, verification report).
4. Click **Continue in <destination>**. PHERO opens the destination tab, attaches the `.md` file(s) (or pastes inline for short chats), inserts a continuation prompt, and leaves you to press Send.

Saved `.md` and multi-part `.zip` exports can be resumed from **Settings → Import .md / .zip**.

## Screenshots

_Screenshots coming soon._

## Install (unpacked)

```bash
git clone https://github.com/AllenJohnn/phero.git
cd phero
npm ci
npm run build
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `dist/`.

To create a release ZIP (`phero-v<version>.zip`), run `npm run package`.

## Limitations

- **Private web endpoints**: Providers may change API shapes or DOM selectors without notice. See [docs/LIMITATIONS.md](./docs/LIMITATIONS.md).
- **ChatGPT v2 verification**: v2 does not expose `parent` links; Standard verification relies on `has_previous_page === false`, `tail == current_node`, unique IDs, and page-size sum.
- **Attachments**: Binary blobs are not re-uploaded; non-text turns use continuity placeholders (`[Image attached]`, `[File attached: <name>]`, `[Generated image]`, `[Code output omitted: N lines]`).
- **Active branch only**: Branched chats export the active branch.
- **Browser support**: Chrome / Chromium 116+ (MV3).

## Development

```bash
npm run check:all   # lint + dead-code + unit tests + build + size gate + audit:prod
npm run test:e2e    # Playwright MV3 E2E suite (axe-core, keyboard, visual baselines)
npm run build       # production build into dist/
npm run lint        # ESLint strict check
npm run dead        # shipped-reachability and unused-export check
npm run package     # build and zip dist/ into phero-v<version>.zip
```

See [docs/README.md](./docs/README.md) for architecture, testing, performance, security, and threat-model docs. Policies: [PRIVACY.md](./PRIVACY.md) · [SECURITY.md](./SECURITY.md) · [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

MIT — see [LICENSE](./LICENSE).
