# Limitations & Responsible Use

## Private Endpoint Risk
ChatGPT (`backend-api`), Claude (`/api/organizations/...`), and Gemini (`batchexecute`) do not publish stable public APIs for extracting full chat history. Providers may change response shapes, rate limits, or DOM structure without notice. PHERO mitigates this via:
- Schema validation (`src/adapters/chatgpt/schema-guard.js`) returning `ENDPOINT_CHANGED`.
- Self-adapting pagination discovery (`src/adapters/chatgpt/api-pagination.js`).
- Offline **Import conversation** support (`src/core/context/conversation-io.js`) for official `.zip` / `conversations.json` exports.

## Official Export & Memory-Import Alternatives
Providers now offer native export/import features that may make an extension handoff unnecessary depending on your workflow:
- **Google Gemini**: Supports `Settings > Import memory to Gemini` and full chat history `.zip` migration (up to 5 GB, personal Google accounts only; unavailable for Workspace/school/supervised accounts and restricted in EEA, Switzerland, and the UK).
- **Claude (Anthropic)**: Supports a copy-paste prompt workflow to migrate preferences/context into Claude memory (primarily paid tiers: Pro/Max/Team/Enterprise) and **Settings → Privacy → Export data** for JSON/ZIP archives.
- **ChatGPT (OpenAI)**: Supports **Settings → Data controls → Export data** for asynchronous `.zip` exports (`conversations.json`), which you can load offline into PHERO via **Import conversation** or `npm run verify:export`.

Because official memory imports compress chats into summaries and ZIP exports arrive asynchronously (with expiring download links), PHERO complements them when you need an instant, local, verbatim single-conversation handoff with full code blocks.

## Private Endpoints & Rate Limits
ChatGPT (`backend-api`), Claude (`/api/organizations/...`), and Gemini (`batchexecute`) do not publish stable public APIs for extracting full chat history. Endpoints, payload shapes, DOM selectors, and rate limits can change without notice.

## Provider Terms of Service
Automated access to undocumented internal web endpoints — even for your own authenticated data — may conflict with OpenAI, Anthropic, or Google Terms of Service or trigger rate limits / account restrictions. PHERO runs strictly **on demand from the user's own authenticated browser tab** with adaptive backoff, never runs in the background, never redistributes conversations, and never auto-sends prompts. If you prefer zero internal-endpoint usage, use the provider's official export + PHERO's offline **Import conversation** flow.

## What `PARTIAL` and `UNKNOWN` Mean
- **`COMPLETE` (Standard verification — fast path)**: ChatGPT's v2 paginated API never returns `parent` links on messages, so `HEAD_IS_ROOT` and `CHAIN_INTEGRITY` are **not available from this endpoint** and are not implied on v2 captures. Instead, Standard verification relies on four checks:
  1. The server explicitly returns `has_previous_page === false`.
  2. The newest message ID matches `current_node` (`tail == current_node`).
  3. All message IDs are unique (`NO_DUPLICATES`).
  4. The deduplicated message count equals the sum of page sizes (`orderedRaw.length === sumPageSizes`).
  When those hold and no hard check fails (such as an `ORDER` timestamp drop `> 60 s`), PHERO finishes immediately and skips blocking legacy/DOM checks.
- **Deep verify (optional)**: Users can click **Deep verify** on the summary card (or enable *Deep verify after capture* in Options, default OFF) to run an independent legacy mapping cross-check in the background with a 15 s timeout and Cancel button. Deep verify compares ordered IDs of shown turns (reporting hash-prefix diffs and ignoring pure classification differences) and **never alters or reorders** the already captured content.
- **`PARTIAL`**: One or more core checks failed (for example, rate limit stopped pagination, broken parent chain, duplicate IDs, timestamp decrease `> 60 s`, post-merge order guard `ORDER_BROKEN`, stage timeout `STAGE_TIMEOUT:<stage>`, or user clicked **Finish now**). PHERO warns the user before handoff and injects an explicit `Partial history` notice into the destination prompt and banner.
- **`UNKNOWN`**: Required proof metadata (such as `has_previous_page` or quiet-top confirmation) was unavailable. PHERO never upgrades `UNKNOWN` to `COMPLETE` based on message count alone.

## Supported Browsers
- **Supported**: Google Chrome and Chromium-based browsers supporting Manifest V3, `chrome.storage.session`, and IndexedDB in service workers.
- **Not currently targeted**: Firefox (different MV3 background model) and Safari.

## Official Export Alternative
If any private endpoint fails or changes, export directly from the provider (e.g., ChatGPT **Settings → Data controls → Export data**) and use PHERO's **Import conversation** button or `npm run verify:export`.

## Drift & Diagnostics Scope
- Selector configs live in `src/adapters/<provider>/config.js` with ordered fallbacks; when all fallbacks fail, PHERO reports `SELECTOR_MISSING:<name>` and falls back to downloading `.md`.
- **Copy full test report** hashes page URLs and strips message text and tokens, so live-test reports are safe to attach to public GitHub issues.
