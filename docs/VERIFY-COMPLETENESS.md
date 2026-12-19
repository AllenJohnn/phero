# Verifying ChatGPT Capture Completeness

This guide gives a reproducible, ground-truth procedure to verify that PHERO captured **every active-branch message** of a long ChatGPT conversation without missing, duplicating, or reordering turns.

## Prerequisites

- PHERO built and loaded in Chrome (`dist/`).
- Node.js 20+ installed locally (for `npm run verify:export`).
- Access to the ChatGPT conversation you want to verify.

## Step 1 — Capture in PHERO & Copy Verification Report

1. Open the long ChatGPT conversation in Chrome (`https://chatgpt.com/c/<id>`).
2. Open the PHERO popup and click **Capture**.
3. Check the status badge (`COMPLETE`, `PARTIAL`, or `UNKNOWN`) and expand **How we verified this** to inspect every automated check (`PAGINATION_END`, `HEAD_IS_ROOT`, `TAIL_IS_CURRENT`, `CHAIN_INTEGRITY`, `NO_DUPLICATES`, `ORDER`, `CURSOR_PROGRESS`, `COUNT_CONSISTENCY`).
4. Click **Copy verification report** and save the clipboard JSON as `phero-verification-report.json`.
   - Privacy check: the report contains **only** SHA-256 hashes of message IDs, check results, role counts, page sizes, and timing — never raw IDs, tokens, or message text.

## Step 2 — Export Official Ground Truth from ChatGPT

1. In ChatGPT, open **Settings → Data controls → Export data**.
2. Confirm the export request and download the `.zip` archive from the email link.
3. You do **not** need to extract the archive; `verify:export` reads `conversations.json`, sharded `conversations-NNN.json` files inside a folder, or the `.zip` directly.

## Step 3 — Run Independent Ground-Truth Comparison

```bash
npm run verify:export -- <path-to-export.zip-or-conversations.json> "<conversation-id-or-exact-title>" phero-verification-report.json
```

The script walks `current_node` → `parent` → root inside the official export's `mapping` tree and compares:
- Total active-branch message count
- Per-role counts (`user`, `assistant`, `system`, `tool`, `hidden`, `other`, `visibleTurns`, `totalRaw`)
- First and last message ID SHA-256 hashes
- Full ordered list of message ID SHA-256 hashes

Exit code `0` prints `PASS` with exact counts. Exit code `1` prints `FAIL` along with the exact `firstMismatchIndex` and every mismatching field.

## Step 4 — 2-Minute Manual Spot Check

Even when automated checks pass, do a quick visual sanity check:

1. Scroll to the **very top** of the ChatGPT thread. Confirm the first visible user message matches the top of the exported `.md` file.
2. Scroll to the **very bottom** of the ChatGPT thread. Confirm the final message matches the bottom of the exported `.md` file.
3. Confirm the **visible turn count** shown in PHERO matches the turns you see (remember: regenerated answers on alternate branches are skipped and reported as `Active branch only (n alternate answers skipped)`).

## Results Table Template

| Date | Conversation Label | Approx Length | PHERO Status | Export `verify:export` | `firstMismatchIndex` | Alternate Answers Skipped | Top/Bottom Spot Check | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| YYYY-MM-DD | e.g. Architecture Thread (100 msg) | 100 | | PASS / FAIL | | | Yes / No | |
| YYYY-MM-DD | e.g. Research Chat (500 msg) | 500 | | PASS / FAIL | | | Yes / No | |
| YYYY-MM-DD | e.g. Long Coding Session (1,000+ msg) | 1,000+ | | PASS / FAIL | | | Yes / No | |
