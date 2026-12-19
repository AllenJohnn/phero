# PHERO Live-Test Kit (`v0.5.0`)

Use this checklist when testing PHERO on real ChatGPT, Claude, and Gemini accounts. After any failure or partial capture, open **PHERO Popup → Settings → Diagnostics → Copy full test report** (zero message text, tokens, or raw conversation IDs are included).

## Pre-flight Checklist
- [ ] Unpacked extension loaded from `dist/` (or `phero-0.5.0.zip`).
- [ ] Optional: open provider tab with `?phero_debug=1` (or enable **Verbose diagnostics** in Settings) to capture extra step timings and selector match indices.
- [ ] Signed into ChatGPT, Claude, and Gemini in the same Chrome profile.

## Live Test Matrix

| # | Scenario | Steps | Expected Banner / Badge | Evidence to Check | Result (PASS/FAIL) | Notes / Report Ref |
|---|---|---|---|---|---|---|
| 1 | ChatGPT ~100 messages | Open a ~100-msg chat → Capture → Copy verification report | Green `COMPLETE` badge, role breakdown visible | Report JSON: `PAGINATION_END`, `HEAD_IS_ROOT`, `TAIL_IS_CURRENT`, `CHAIN_INTEGRITY` all `pass` | | |
| 2 | ChatGPT ~500 messages | Open a ~500-msg chat → Capture | Green `COMPLETE` badge; live pill shows pages + msgs + elapsed | Verify against `conversations.json` export with `npm run verify:export` | | |
| 3 | ChatGPT 1,000+ messages | Open a 1,000+-msg chat → Capture (note method & duration) | Green `COMPLETE` (or amber `PARTIAL` with exact plain-English reason, never false `COMPLETE`) | Export comparison PASS/FAIL + `trace[]` if fallback triggered | | |
| 4 | ChatGPT → Claude | Run handoff from a captured chat to Claude (file mode) | Destination banner: `Attached (.md) · Review the attached file, then press Send` (with `(n parts)` if split) | `.md` attached in composer; prompt inserted; never auto-sent | | |
| 5 | ChatGPT → Gemini | Run handoff from a captured chat to Gemini (file mode) | Destination banner: `Attached (.md) · Review the attached file, then press Send` | `.md` attached or clean download fallback banner if attach missing | | |
| 6 | Claude → ChatGPT | Open a multi-turn Claude chat → Capture → Continue in ChatGPT | Status badge (`COMPLETE`/`PARTIAL`/`UNKNOWN`), role counts, attached `.md` | Check multi-org 403 fallback works silently if applicable | | |
| 7 | Gemini → Claude | Open a multi-turn Gemini chat → Capture → Continue in Claude | Status badge (`UNKNOWN` unless top + quiet-period proved) | Check `load-more` control flags non-`COMPLETE` | | |
| 8 | Import from export | Popup → Import → select `.md`, `.json`, or ChatGPT `.zip` export | Searchable list appears; selecting loads `CaptureSummaryCard` and hands off | Confirm UI stays responsive and destination receives `.md` | | |
| 9 | DOM fallback scenario | Block `/backend-api/conversations/*` in DevTools Network → Capture | Method switches to `DOM`; pill shows merged count (`API + DOM`) | Never upgrades partial API capture to `COMPLETE` without overlap proof | | |
| 10 | Large multi-part handoff | Capture a very large chat (> 3 MB / multiple parts) → Send | Summary shows `n parts` + token estimate + `Exclude oldest N` control | All parts attached or cleanly downloaded; banner shows part count | | |
| 11 | Offline / airplane mode mid-capture | Start capture on long chat → toggle DevTools **Offline** mid-run | Clean retry/pause → amber `PARTIAL` (`NETWORK_ERROR`) or `Retry full capture` | Re-enable network → Resume finishes without losing earlier pages | | |

## Submitting Results
Attach your pasted **Full Test Report** using the GitHub **Live test result** issue template (`.github/ISSUE_TEMPLATE/live_test_result.md`). Never paste raw conversation text or session cookies.
