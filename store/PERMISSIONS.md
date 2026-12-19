# Chrome Web Store Permissions Justification — PHERO

| Permission / Host | Required? | Justification |
| --- | --- | --- |
| `storage` | Yes | Stores user preferences (`chrome.storage.local`), lightweight ephemeral handoff metadata (`chrome.storage.session`), and recent capture metadata (no message text). |
| `tabs` | Yes | Reads the active provider tab URL/ID from the popup and creates/targets the specific destination tab for a handoff so unrelated tabs stay isolated. |
| `scripting` | Yes | Injects `content.js` on demand when the user invokes PHERO on a provider tab that was already open before install/reload. |
| `https://chatgpt.com/*`, `https://chat.openai.com/*` | Yes | Captures and injects conversations on ChatGPT. |
| `https://claude.ai/*` | Yes | Captures and injects conversations on Claude. |
| `https://gemini.google.com/*` | Yes | Captures and injects conversations on Gemini. |

Explicitly excluded: `cookies`, `<all_urls>`, `webRequest`, `history`, `alarms`, remote code, `eval`.
