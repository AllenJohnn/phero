# PHERO Evaluation & Completeness Proof Results

This document records automated offline verification results (Vitest unit stress matrix, `verify-against-export` fixture suite, and Playwright MV3 extension E2E tests) alongside a clearly marked template for real-account ChatGPT evaluations.

## 1. Automated ChatGPT Stress Matrix (`tests/adapters/chatgpt-stress.test.js`)

| Scenario | Messages | Page Size | Expected Status | Actual Status | Reason Code | Notes |
| --- | ---: | ---: | --- | --- | --- | --- |
| Linear API capture | 100 | 10 | COMPLETE | COMPLETE | `OK` | 10 pages, SHA-256 report matches |
| Linear API capture | 100 | 50 | COMPLETE | COMPLETE | `OK` | 2 pages, SHA-256 report matches |
| Linear API capture | 100 | 100 | COMPLETE | COMPLETE | `OK` | 1 page, SHA-256 report matches |
| Linear API capture | 500 | 50 | COMPLETE | COMPLETE | `OK` | 10 pages, SHA-256 report matches |
| Linear API capture | 500 | 100 | COMPLETE | COMPLETE | `OK` | 5 pages, SHA-256 report matches |
| Linear API capture | 2,000 | 100 | COMPLETE | COMPLETE | `OK` | 20 pages, SHA-256 report matches |
| Linear API capture | 5,000 | 100 | COMPLETE | COMPLETE | `OK` | 50 pages, ~77 ms total in Vitest |
| Repeated cursor | 120 | 40 | PARTIAL | PARTIAL | `CURSOR_REPEATED` | Never false `COMPLETE` |
| Empty page (`has_previous_page: true`) | 100 | 50 | PARTIAL | PARTIAL | `CURSOR_NO_PROGRESS` | Stops cleanly without infinite loop |
| HTTP 429 + 500 mid-capture | 150 | 50 | COMPLETE | COMPLETE | `OK` | Retries with backoff + `Retry-After` |
| HTTP 401 mid-capture | 150 | 50 | PARTIAL | PARTIAL | `AUTH_EXPIRED` | Refreshes token once, saves resume cache |
| Network drop mid-capture + resume | 150 | 50 | PARTIAL → COMPLETE | PARTIAL → COMPLETE | `NETWORK_ERROR` → `OK` | Resumes from last good cursor |
| Conversation edited mid-capture | 100 | 50 | PARTIAL | PARTIAL | `CONVERSATION_MODIFIED` | Detects `current_node` change |

## 2. Independent Export Comparison (`tests/shared/verify-against-export.test.js`)

| Fixture Scenario | Result | `firstMismatchIndex` | Detail |
| --- | --- | ---: | --- |
| Complete match (40 msg linear) | PASS | -1 | Total, role counts, first/last and full SHA-256 hash order match |
| Truncated capture (missing oldest 20) | FAIL | 0 | Detects missing head immediately |
| Missing middle page (gap at idx 15) | FAIL | 15 | Pinpoints exact first missing message index |
| Duplicated page (overlap at idx 20) | FAIL | 20 | Pinpoints exact duplicate insertion index |
| Regenerated-answer branch (2 alternates) | PASS | -1 | Matches active branch only (`alternateVersionsCount: 2`) |
| Sharded `conversations-*.json` in `.zip` | PASS | -1 | Streamed directory & built-in `zlib` ZIP extraction both pass |

## 3. Performance & Privacy Benchmarks

- **5,000-message streaming render + chunked upload** (`tests/core/perf-5000.test.js`): **48–73 ms** total, well under the 5 s regression budget and 200 MB heap-delta limit.
- **Bundle size gate** (`npm run check:size`): `dist/content.js` = `322,357` bytes (`+11.90%` vs `288,069` baseline, under `+20%` / `345,682` limit).
- **Zero third-party telemetry** (`tests/e2e/privacy-telemetry.spec.js`): PASS — zero requests outside `chatgpt.com`, `chat.openai.com`, `claude.ai`, `gemini.google.com`.

## 4. Real-Chat Manual Verification Results (To Be Filled by User)

> Follow [VERIFY-COMPLETENESS.md](./VERIFY-COMPLETENESS.md) against your own exported ChatGPT `.zip` archive and record results below.

| Date | Chat Label | Approx Length | PHERO Status | `verify:export` | `firstMismatchIndex` | Alternate Answers Skipped | Top/Bottom Spot Check | Notes |
| --- | --- | ---: | --- | --- | ---: | ---: | --- | --- |
| _TBD_ | Real chat #1 | 100 | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | |
| _TBD_ | Real chat #2 | 500 | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | |
| _TBD_ | Real chat #3 | 1,000+ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | |


## Latest Automated Eval Matrix (2026-12-19)

| Scenario | Expected | Captured | Completeness | Status | Method | Elapsed (ms) |
| --- | ---: | ---: | ---: | --- | --- | ---: |
| 50 msgs (normal) | 50 | 50 | 100.0% | COMPLETE | API | 16 |
| 200 msgs (normal) | 200 | 200 | 100.0% | COMPLETE | API | 5 |
| 1000 msgs (normal) | 1000 | 1000 | 100.0% | COMPLETE | API | 18 |
| 3000 msgs (normal) | 3000 | 3000 | 100.0% | COMPLETE | API | 48 |
| 200 msgs (flaky 429) | 200 | 200 | 100.0% | COMPLETE | API | 3 |
