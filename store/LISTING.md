# Chrome Web Store Listing Draft — PHERO

## Single-Purpose Statement
PHERO transfers a user's active AI conversation between ChatGPT, Claude, and Gemini locally inside the browser as clean Markdown files, with completeness verification and manual user review before sending.

## Short Description (<= 132 chars)
Carry conversations forward between ChatGPT, Claude & Gemini locally as verified Markdown—no accounts, no servers, no auto-send.

## Long Description
Move a single AI conversation between ChatGPT, Claude, and Gemini locally without copy-pasting or losing code blocks.

- **Completeness verification**: Independent checks (`PAGINATION_END`, `HEAD_IS_ROOT`, `TAIL_IS_CURRENT`, `CHAIN_INTEGRITY`, `NO_DUPLICATES`, plus `ORDER` warnings for timestamp skew) report `COMPLETE`, `PARTIAL`, or `UNKNOWN`.
- **Resilient capture**: Adaptive backoff with retry, cooldown resume, legacy tree fallback, incremental DOM merge with 15s seeded top confirmation, and a **Finish now** exit button.
- **Full-fidelity Markdown**: Splits large chats into ordered `.md` parts with YAML front matter, dynamic code fences, and a table of contents.
- **Offline import/export**: Import PHERO `.md`/`.json`, ChatGPT exports (`.json`/`.zip`), or Claude exports directly in the popup.
- **100% local & private**: Zero backend servers, zero analytics, zero telemetry. Requests only `storage`, `scripting`, and explicit host permissions for ChatGPT, Claude, and Gemini (`tabs` and `cookies` are not requested). Never logs tokens or message text. Never auto-sends.

## Important Disclosures
- PHERO uses undocumented internal web endpoints (with DOM and offline-export fallbacks) that providers may change without notice; using automated extraction tools may be subject to provider Terms of Service.
- For full-account migrations or memory summaries, consider each provider's official tools (Gemini's `.zip`/memory import, Claude's memory import prompt, and ChatGPT/Claude official data exports).

## Screenshots Checklist (1280×800)
- [ ] Popup showing active ChatGPT conversation and destination buttons
- [ ] Capture summary card showing `COMPLETE` badge, role counts, and expanded **How we verified this**
- [ ] Destination Claude/Gemini tab showing attached `.md` file + review banner
- [ ] Settings panel grouped into Capture, Handoff, Privacy, Diagnostics
- [ ] Import conversation panel searching a multi-chat export
