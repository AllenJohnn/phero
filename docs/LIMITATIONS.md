# Limitations & Responsible Use

## Private Endpoint Risk
ChatGPT (`backend-api`), Claude (`/api/organizations/...`), and Gemini (`batchexecute`) do not publish stable public APIs for extracting full chat history. Providers may change response shapes, rate limits, or DOM structure without notice. PHERO mitigates this via:
- Schema validation (`src/adapters/chatgpt/schema-guard.js`) returning `ENDPOINT_CHANGED`.
- Self-adapting pagination discovery (`src/adapters/chatgpt/api-pagination.js`).
- Offline **Import conversation** support (`src/core/context/conversation-io.js`) for official `.zip` / `conversations.json` exports.

## Provider Terms of Service
Automated scraping or extraction may be subject to each provider's terms of service. PHERO runs strictly **on demand from the user's own authenticated browser tab** with adaptive rate-limiting, never runs in the background, never redistributes conversations, and never auto-sends prompts.

## What `PARTIAL` and `UNKNOWN` Mean
- **`COMPLETE`**: All core completeness checks passed (end-of-history confirmed, root reached, tail matches `current_node`, unbroken parent chain, unique IDs, monotonic timestamps).
- **`PARTIAL`**: One or more core checks failed (for example, rate limit stopped pagination, missing middle page, or load-more button remained). PHERO warns the user before handoff and injects an explicit `Partial history` notice into the destination prompt and banner.
- **`UNKNOWN`**: Required proof metadata (such as `has_previous_page` or quiet-top confirmation) was unavailable. PHERO never upgrades `UNKNOWN` to `COMPLETE` based on message count alone.

## Supported Browsers
- **Supported**: Google Chrome and Chromium-based browsers supporting Manifest V3, `chrome.storage.session`, and IndexedDB in service workers.
- **Not currently targeted**: Firefox (different MV3 background model) and Safari.

## Official Export Alternative
If any private endpoint fails or changes, export directly from the provider (e.g., ChatGPT **Settings → Data controls → Export data**) and use PHERO's **Import conversation** button or `npm run verify:export`.

## Drift & Diagnostics Scope
- Selector configs live in `src/adapters/<provider>/config.js` with ordered fallbacks; when all fallbacks fail, PHERO reports `SELECTOR_MISSING:<name>` and falls back to downloading `.md`.
- **Copy full test report** hashes page URLs and strips message text and tokens, so live-test reports are safe to attach to public GitHub issues.
