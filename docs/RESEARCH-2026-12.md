# PHERO Research Notes — December 2026

**Access date:** 2026-12-27  
**Tooling used:** Web search (`search_web`) + repository inspection. Direct interactive login against live ChatGPT/Claude/Gemini production accounts is unavailable in this environment; all unverified live-endpoint or policy nuances are marked **UNVERIFIED**.

---

## 1. ChatGPT Web Conversation Endpoints, Pagination, Ordering, and Rate Limits

### Findings
- **Undocumented internal endpoints:** ChatGPT's web frontend uses internal `chatgpt.com/backend-api/*` endpoints (distinct from the official public OpenAI API at `api.openai.com/v1/`). These endpoints are undocumented and may change without notice.
  - Paginated conversation endpoint (`/backend-api/conversations/{id}` with `page_info` / `start_cursor` / `has_previous_page`) — cursor-based pagination avoids drift when messages are added/deleted during iteration.
  - Legacy mapping endpoint (`/backend-api/conversation/{id}`) — returns a dictionary `mapping` of node UUIDs (`id`, `message`, `parent`, `children`) plus a `current_node` leaf pointer defining the active branch.
- **Ordering and `create_time`:** Tree traversal from `current_node` via `parent` pointers defines the authoritative conversation sequence. `create_time` timestamps are generally monotonic, but hidden/system/tool nodes, clock skew, or regeneration edits can produce null, zero, missing, or out-of-order timestamps even when the parent chain is intact.
- **Rate limits & `Retry-After`:** Exact rate-limit thresholds on internal `/backend-api/*` routes are undocumented (**UNVERIFIED**). Community exporters handle HTTP `429` with exponential backoff honoring `Retry-After` and cooldown pauses, falling back to legacy/DOM when exhausted.
- **Mature open-source exporters:** Walk the `mapping` tree backwards from `current_node` to avoid branch leakage, filter visually hidden/system messages unless opted in, and tolerate missing/non-monotonic timestamps without failing integrity when the parent chain is intact. (Specific exporter repo comparisons: **UNVERIFIED** without browsing individual GitHub repos.)

### Sources (accessed 2026-12-27)
- Third-party GitHub discussions on `/backend-api/conversations` pagination: `https://github.com` (search redirect via Vertex AI Search)
- Hacker News discussion on internal ChatGPT web backend endpoints: `https://ycombinator.com`
- OpenAI public API vs internal web app overview: `https://datastudios.org`

### Verified vs Third-Party
- **Verified (via repo fixtures & code):** Dual support for v2 paginated messages and legacy `{ mapping, current_node }` tree; parent-chain walk order; `is_visually_hidden_from_conversation` metadata flag.
- **Third-party report / UNVERIFIED:** Exact current field names or rate-limit headers on live `chatgpt.com/backend-api/conversations/{id}` in December 2026.

### Decision for PHERO
- Keep `v2 -> legacy mapping -> incremental DOM merge` fallback chain.
- Evaluate `ORDER` after walking the parent chain from `current_node`, ignore hidden/system/tool/null-timestamp nodes, tolerate `<= 2s` decreases, and treat standalone `ORDER` anomalies as `COMPLETE` with a warning (Part 0.1, shipped).
- Cap API-seeded DOM quiet-top confirmation at `15s` with `3 min` hard no-progress ceiling and a **Finish now** button (Part 0.2, shipped).
- Always document private-endpoint fragility and promote official `.zip` import as the durable fallback (Part 2.9).

---

## 2. Claude.ai & Gemini Web Structures, 2026 Changes, and Official Import/Export Features

### Findings
- **Official memory & history migration features exist now:**
  - **Google Gemini:** Offers `Settings > Import memory to Gemini` and full chat history migration pipelines accepting `.zip` archives up to 5 GB from platforms like ChatGPT and Claude (personal Google accounts only; restricted for Workspace/school/supervised accounts and unavailable in the EEA, Switzerland, and UK due to regional compliance).
  - **Claude (Anthropic):** Provides a copy-paste prompt workflow to migrate preferences/style/project context into Claude's memory engine, plus `Settings -> Privacy -> Export data` for JSON/ZIP exports. Automated memory/import workflows are generally gated to paid tiers (Pro/Max/Team/Enterprise).
- **Limitations of official imports:** Official migrations focus on high-level memory summaries or asynchronous ZIP exports (download links expire within 24 hours). Rich media, attachments, tool outputs, and deeply nested branching conversations are often stripped or compressed — they **complement** rather than replace an instant single-thread handoff with verbatim code blocks and full markdown transcripts.
- **Web UI changes:** Both platforms moved memory controls into dedicated Settings panels and segmented memory entries by topic/project. Internal DOM/RPC details (`batchexecute` `hNvQHb`, Claude `/api/organizations/{org}/chat_conversations/{id}`) remain undocumented and subject to change (**UNVERIFIED** against live production accounts).

### Sources (accessed 2026-12-27)
- Google Blog announcement on Gemini import features: `https://blog.google`
- Google Help Center (regional/account eligibility): `https://google.com`
- Claude Help Center on memory import: `https://claude.com`
- Mashable & IndiaTimes coverage of Gemini/Claude migration flows: `https://mashable.com`, `https://indiatimes.com`
- Third-party export/import analyses: `https://pryzm-memory.com`, `https://admix.software`

### Verified vs Third-Party
- **Third-party / official announcements:** Presence of Gemini ZIP/memory import and Claude copy-paste memory import with regional/tier gating.
- **UNVERIFIED:** Exact live DOM selectors and internal RPC schemas on `claude.ai` and `gemini.google.com` as of 2026-12-27.

### Decision for PHERO
- Explicitly note official import/export alternatives and their trade-offs (asynchronous email ZIP, regional/tier restrictions, lossy memory summaries) in `docs/LIMITATIONS.md` and `store/LISTING.md` (Part 2.9).
- Keep PHERO focused on instant, local, verbatim single-conversation handoff with full code blocks and offline `.md`/`.json`/`.zip` import-export.
- Keep Gemini `batchexecute` RPC strictly experimental and opt-in (default off).

---

## 3. Chrome MV3 Technical Constraints

### Findings
- **`chrome.runtime.sendMessage` / `tabs.sendMessage` payload limit:** Hard IPC limit is roughly **64 MiB** (structured cloning/serialization ceiling; base64 adds ~33% overhead, so raw binary safety ceiling is ~45–48 MB). Best practice is to chunk large text payloads well below this ceiling (e.g., `<= 512 KB`–`1 MB` per message) or persist in IndexedDB and send lightweight reference keys.
- **`chrome.storage.session` quota:** **10 MB** in-memory storage per extension. Cleared on browser restart, update, or disable; survives service worker idle shutdowns. Default access level excludes content scripts unless explicitly opened via `setAccessLevel` (keeping it trusted-context/background-only is safer).
- **IndexedDB in extension service workers:** Available in MV3 service workers and shares browser origin quota (typically generous percentage of free disk, exact cap browser/disk-dependent — **UNVERIFIED** exact fixed MB ceiling in Chrome 2026). Always handle `QuotaExceededError` and purge transient blobs promptly.
- **Service worker lifetime & keep-alive:** Automatically terminates after **30 seconds of inactivity**; single event handlers are capped at **5 minutes**. Module-scope JS variables are wiped on termination. Best practice: checkpoint state in `chrome.storage.session` / IndexedDB between chunk steps rather than relying on aggressive artificial keep-alive loops. Long-lived `chrome.runtime.connect` ports reset idle timers only while active and are not a substitute for persistence.
- **`tabs` permission vs `host_permissions`:** When an extension declares explicit `host_permissions` (for PHERO: the 4 AI provider origins), `chrome.tabs.query` returns `url` and `title` for matching tabs **without** requiring the broad `"tabs"` permission! Removing `"tabs"` eliminates the heavy "Read your browsing history" store warning if no non-host tab URLs are needed.
- **`run_at`: `document_idle` vs `document_start`:** `document_start` runs before DOM construction and CSS/scripts, risking blocking First Paint / LCP when executing large bundles (~311 KB). `document_idle` (Chrome's default) runs after DOM construction when the main thread is settling, drastically reducing impact on host page load.

### Sources (accessed 2026-12-27)
- Chrome Developers docs — `chrome.storage.session`: `https://developer.chrome.com/docs/extensions/reference/api/storage` (via vertexaisearch `chrome.com`)
- Chrome Developers docs — Service worker lifecycle: `https://chrome.com`
- Chrome Developers docs — Permissions (`tabs`, `host_permissions`, `activeTab`): `https://chrome.com`
- Chrome Developers docs — Content scripts (`run_at`): `https://chrome.com`
- MDN Web Docs — `runtime.sendMessage`: `https://mozilla.org`
- Community benchmarks on `document_start` vs `document_idle` and 64 MB IPC ceiling: `https://dev.to`, `https://stackoverflow.com`

### Verified vs Third-Party
- **Verified (official Chrome/MDN docs):** 30s idle timeout, 5-min event ceiling, 10 MB `storage.session` quota, ~64 MB IPC ceiling, `document_idle` default recommendation, `host_permissions` covering `tab.url`/`tab.title` on matching origins.
- **UNVERIFIED:** Exact per-extension IndexedDB disk quota formula on every OS/disk size.

### Decision for PHERO
- **Permissions (Part 2.1):** Test removing `"tabs"` from `manifest.json`; verify popup tab detection and full E2E pass. Update `PRIVACY.md` and `store/PERMISSIONS.md` to match.
- **Content script timing (Part 2.2):** Switch `run_at` to `"document_idle"` after confirming nothing requires `document_start` (PHERO no longer monkey-patches `window.fetch` in `page-world.js`). Measure and record mock-page load timing in `docs/TESTING.md`.
- **Large payload transfer (Part 2.3):** Ensure NO single `sendMessage` exceeds a conservative cap (e.g., `512 KB`–`1 MB`, far under 64 MB). Chunk `PHERO_LAUNCH_HANDOFF` / `PHERO_RENDER_MARKDOWN` / `PHERO_PUT_HANDOFF_CHUNK` and test a 20 MB payload!
- **Service worker lifetime (Part 2.4):** Persist handoff state and chunk progress in `chrome.storage.session` / IndexedDB so SW restarts mid-upload or mid-wait recover seamlessly; add a chaos test simulating SW state wipe.

---

## 4. Chrome Web Store Policies (2026) & Provider Terms of Service

### Findings
- **Chrome Web Store Limited Use:** Data accessed by an extension must strictly serve a prominently disclosed single purpose. No selling, ad targeting, data brokering, or unauthorized human reading of user content. Local-only processing with zero telemetry aligns well with Limited Use.
- **Remote Code Ban:** MV3 strictly prohibits executing remotely hosted JS/code. All executable logic must be bundled in the `.zip` package (already verified by `tests/shared/csp-and-remote-code.test.js`).
- **Permissions Justification:** Reviewers scrutinize `"tabs"` and broad `host_permissions`; minimizing to explicit hosts and avoiding `"tabs"` / `"cookies"` improves approval odds and user trust.
- **Provider Terms of Service (OpenAI, Anthropic, Google):** Automated scraping or accessing undocumented internal web endpoints (even for a user's own data) can conflict with provider Terms of Service or trigger anti-abuse rate limits / account restrictions. Exact 2026 clause wording for each provider's consumer ToS was not directly fetched (**UNVERIFIED** verbatim clauses).

### Sources (accessed 2026-12-27)
- Chrome Web Store Developer Program Policies (Limited Use & Remote Code): `https://chrome.com`
- OpenAI / Anthropic enterprise & consumer policy pages: `https://openai.com`, `https://claude.com`

### Verified vs Third-Party
- **Verified (CWS policy summaries):** Remote code prohibition, Limited Use single-purpose restriction, scrutiny on `"tabs"` and host permissions.
- **UNVERIFIED:** Verbatim 2026 Terms of Service clauses for automated user-initiated access on OpenAI, Anthropic, and Google consumer tiers.

### Decision for PHERO
- Remove `"tabs"` if all tests pass (Part 2.1).
- Document ToS risks, undocumented endpoint usage, and official export/import alternatives transparently in `docs/LIMITATIONS.md` and `store/LISTING.md` (Part 2.9). Avoid exaggerated compliance or permanence marketing claims.

---

## 5. Accessibility & UX Conventions for Extension Popups & Shadow DOM UI

### Findings
- **Shadow DOM:** Always use `mode: 'open'` so screen readers and accessibility tooling can inspect the tree. Keep ARIA ID references (`aria-labelledby`, `aria-describedby`, `aria-controls`) inside the same shadow root because IDs do not cross shadow boundaries.
- **Focus management:** Move initial focus logically inside popups/menus, trap focus in modals, and restore focus to the trigger when closing sub-views or pressing `Escape`.
- **ARIA live regions:** Use `aria-live="polite"` with `aria-atomic="true"` for capture progress, verification results, and non-fatal warnings. Reserve `aria-live="assertive"` / `role="alert"` for fatal errors requiring immediate attention.
- **Contrast & scaling:** Maintain WCAG 2.1/2.2 AA contrast (`4.5:1` normal text, `3:1` large text and UI controls) across both dark/light themes and support 200% zoom without clipping.
- **Progress & error UX:** Popular exporters surface clear method badges (`API` / `DOM`), concrete counts, actionable plain-English error messages, and one-click fallback downloads/exports instead of silent hangs.

### Sources (accessed 2026-12-27)
- Chrome extension accessibility & `commands` API: `https://chrome.com`
- Accessibility testing & live regions: `https://susatest.com`, `https://google.com`

### Verified vs Third-Party
- **Verified (standards & repo audit):** Open Shadow DOM, `aria-live="polite"` for progress, `role="alert"` for errors, WCAG AA contrast (audited in `tests/e2e/a11y-and-layout.spec.js` via `@axe-core/playwright`).

### Decision for PHERO
- Preserve PHERO's existing dark visual identity, `mode: 'open'` shadow root, `aria-live="polite"` progress banners, and `Escape` keyboard support.
- Show explicit wait countdowns and a **Finish now** action instead of indefinite spinners (Part 0.2, shipped).

---

## 6. Continuation Prompt Engineering, Context Windows & File Limits

### Findings
- **Documented limits (third-party aggregations, verify against current pricing pages for exact tier changes):**
  - **Claude:** Up to **500 MB** per file in chat (up to **20 files** per chat); Projects knowledge base up to **30 MB** per file; PDFs up to 1,000 pages; context window up to **1M tokens** on modern tiers (lower on some plans/models — **UNVERIFIED** exact free-tier cap).
  - **Gemini (web apps):** Up to **100 MB** per standard document file (up to **10 files** per prompt); free/standard tiers ~32K active context window, scaling to **1M tokens** on Google AI Pro/Ultra.
- **Prompting best practices for attached transcripts:**
  - Keep the prompt short and directive so the model focuses on the attached file instead of re-reading bloated boilerplate.
  - State the role/task clearly ("Read the attached conversation transcript in order from oldest to newest").
  - Explicitly state the resumption point ("Continue seamlessly from the last assistant message without repeating or summarizing the whole transcript unless asked").
  - Tell the model how to handle **partial history** (when older turns are missing, acknowledge the gap briefly and don't hallucinate earlier context).
  - Tell the model how to preserve **code blocks, exact identifiers, constraints, and formatting**.
  - Include structured YAML front matter in the attached `.md` (`source`, `captured_at`, `status`, `method`, `counts`, `phero_version`, `notes`) so both Claude and Gemini immediately understand provenance and completeness.

### Sources (accessed 2026-12-27)
- Claude upload & context limits: `https://memorylake.ai`, `https://documerg.com`, `https://agensi.io`
- Gemini upload & context limits: `https://otio.ai`, `https://datastudios.org`

### Verified vs Third-Party
- **Third-party reports (mark tier-specific numbers UNVERIFIED):** 500 MB / 20 files / 1M tokens (Claude); 100 MB / 10 files / 32K free vs 1M Pro/Ultra (Gemini). PHERO's conservative split defaults (`1.5 MB` parts, `8 MB` warning) sit safely far beneath every reported file-size limit.

### Decision for PHERO
- Upgrade the generated short prompt and `.md` YAML front matter in `src/core/context/prompt-builder.js` and `src/core/context/markdown-renderer.js` with concise, role-explicit instructions for resuming from the last assistant message, handling partial history honestly, and preserving code blocks verbatim (Part 2.8).
- Add snapshot tests for both Claude and Gemini prompts and front matter.
- Keep conservative split defaults (`1.5 MB` per part) to ensure reliable uploads across free and paid tiers.
