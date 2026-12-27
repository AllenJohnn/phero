# Chrome Web Store Permissions Justification — PHERO

| Permission / Host | Required? | Justification |
| --- | --- | --- |
| `storage` | Yes | Stores user preferences (`chrome.storage.local`), lightweight ephemeral handoff metadata and tab-scoped verification reports (`chrome.storage.session`), and recent capture metadata (no message text). |
| `scripting` | Yes | Injects `content.js` on demand when the user invokes PHERO on a provider tab that was already open before install/reload. |
| `https://chatgpt.com/*`, `https://chat.openai.com/*` | Yes | Reads active tab URL/title on ChatGPT, captures and injects conversations. |
| `https://claude.ai/*` | Yes | Reads active tab URL/title on Claude, captures and injects conversations. |
| `https://gemini.google.com/*` | Yes | Reads active tab URL/title on Gemini, captures and injects conversations. |

Explicitly excluded: `tabs`, `cookies`, `<all_urls>`, `webRequest`, `history`, `alarms`, remote code, `eval`. (`tabs` was removed in v0.5.1 because explicit `host_permissions` already grant `url`/`title` access on matching provider tabs.)
