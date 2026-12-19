# Chrome Web Store Listing Draft — PHERO

## Single-Purpose Statement
PHERO transfers a user's active AI conversation between ChatGPT, Claude, and Gemini locally inside the browser as clean Markdown files, with completeness verification and manual user review before sending.

## Short Description (<= 132 chars)
Carry conversations forward between ChatGPT, Claude & Gemini locally as verified Markdown—no accounts, no servers, no auto-send.

## Long Description
Move long AI conversations between ChatGPT, Claude, and Gemini without copy-pasting or losing earlier turns.

- **Verified completeness**: Independent checks (`PAGINATION_END`, `HEAD_IS_ROOT`, `TAIL_IS_CURRENT`, `CHAIN_INTEGRITY`, `NO_DUPLICATES`, `ORDER`) report `COMPLETE`, `PARTIAL`, or `UNKNOWN`.
- **Resilient capture**: Adaptive backoff with retry, 60-second cooldown resume, legacy tree fallback, and incremental DOM merge.
- **Full-fidelity Markdown**: Splits large chats into ordered `.md` parts with YAML front matter, code fences, and a table of contents.
- **Offline import/export**: Import PHERO `.md`/`.json`, ChatGPT exports (`.json`/`.zip`), or Claude exports directly in the popup.
- **100% local & private**: Zero backend servers, zero analytics, zero telemetry. Never logs tokens or message text. Never auto-sends.

## Screenshots Checklist (1280×800)
- [ ] Popup showing active ChatGPT conversation and destination buttons
- [ ] Capture summary card showing `COMPLETE` badge, role counts, and expanded **How we verified this**
- [ ] Destination Claude/Gemini tab showing attached `.md` file + review banner
- [ ] Settings panel grouped into Capture, Handoff, Privacy, Diagnostics
- [ ] Import conversation panel searching a multi-chat export
