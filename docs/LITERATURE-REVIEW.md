# PHERO Literature Review & Research Gap Statement (2025–2026)

## 1. Introduction

Users increasingly conduct multi-day software engineering, research, and writing workflows inside web-based Large Language Model (LLM) assistants (ChatGPT, Claude, and Gemini). As sessions grow beyond platform context windows, rate limits, or subscription tiers, users frequently migrate an ongoing conversation from one assistant to another. This review synthesizes 2025–2026 literature and engineering notes across five themes that directly motivate PHERO's design: internal web-endpoint fragility, DOM/endpoint drift, extension-side chat-data privacy threats, MV3 performance constraints, and long-context continuation quality.

## 2. Theme Synthesis

### 2.1 Private Web Endpoints, Pagination & Completeness Verification
Prior PHERO research (`docs/RESEARCH-2026-12.md`, `docs/RESEARCH-VERIFY-2026-12.md`) and community exporter discussions (2025–2026; `github.com`, `ycombinator.com`, `reddit.com`) document that ChatGPT, Claude, and Gemini expose undocumented internal web endpoints rather than stable public export APIs. Recurring failure modes include cursor-format drift, gradual legacy-vs-paginated rollouts (`/backend-api/conversation/{id}` vs. `/backend-api/conversations/{id}`), HTTP `429` throttling, HTTP `413` (`conversation_length_exceeds_limit`) responses on very long chats, and silent truncation when callers treat a missing `has_previous_page` flag or absent cursor as end-of-history. Mature community exporters mitigate branch leakage by walking `mapping` trees backwards from `current_node` via `parent` pointers and treating virtualized DOM turn counts only as a lower bound.

*Verification status:* Core tree-vs-paginated patterns are verified in repository fixtures and tests; exact live 2026 rollout percentages and rate-limit thresholds remain **UNVERIFIED**.

### 2.2 DOM & Endpoint Drift Resilience
Web scraping and browser-extension engineering literature (2025–2026; search summaries citing `exa.ai`, `firecrawl.dev`) emphasizes replacing brittle hashed CSS selectors with ordered fallback cascades: stable `data-*` attributes and ARIA roles first, followed by semantic tag/structural alternation heuristics, paired with explicit health diagnostics when selectors disappear. While network interception avoids UI class churn, modern MV3 constraints and provider ToS caution against hidden background scraping or `MAIN`-world monkey-patching.

*Verification status:* Specific live 2026 ChatGPT/Claude/Gemini selectors cannot be confirmed offline and are tracked via `MANUAL_QA.md` (**UNVERIFIED** live).

### 2.3 Browser-Extension Chat-Data Privacy ("Prompt Poaching")
A pivotal 2025–2026 privacy finding was the **Urban VPN Proxy** incident (reported by security researchers and covered by CSO Online, Malwarebytes, MIT, and the AI Incident Database). Extensions carrying store "Featured" badges injected DOM listeners on ChatGPT, Claude, Gemini, Copilot, Perplexity, DeepSeek, Grok, and Meta AI to exfiltrate full user prompts and assistant responses independently of whether the VPN toggle was active. Because users routinely paste source code, PII, and confidential business context into AI chats, third-party telemetry, excessive permissions (`"tabs"`, `<all_urls>`), and remote code execution represent severe risks.

*Verification status:* Incident mechanism summarized from multiple secondary security reports (`csoonline.com`, `malwarebytes.com`, `incidentdatabase.ai`, `mit.edu`); exact legal filings/dates were not independently fetched (**UNVERIFIED**).

### 2.4 Chrome MV3 Performance, Lazy Loading & Accessibility
Official Chrome Developers documentation and MV3 engineering guides (2025–2026; `developer.chrome.com`, `chrome.com`, `mdn`, `dev.to`) identify four dominant extension constraints: (1) 30-second service worker idle termination requiring persistent checkpointing (`chrome.storage.session` + IndexedDB); (2) ~64 MiB IPC ceiling requiring chunked messaging (`<= 1 MB` per message); (3) content-script parse/execute overhead favoring `run_at: "document_idle"` and minimal/lazy-loaded per-host bundles; and (4) WCAG 2.2 AA contrast, reduced-motion rules inside Shadow DOM, and `aria-live="polite"` regions for long-running operations (`docs/RESEARCH-UI-2026-12.md`; W3C WCAG 2.2, `w3.org/TR/WCAG22/`).

### 2.5 Long-Context Continuation Quality ("Lost in the Middle")
Long-context evaluation research—originating with Liu et al. ("Lost in the Middle", Stanford; `stanford.edu`) and echoed in 2025–2026 multi-needle and agent-handoff analyses (`openlayer.com`, `weaviate.io`, `openreview.net`)—demonstrates a U-shaped attention curve in transformer models: instructions and context placed at the start and end are recalled more reliably than details buried in the middle. Raw concatenation across handoffs causes entity drift, hallucinated continuity, and dropped constraints. Recommended mitigations include bounded structured parts, tables of contents, explicit resumption directives at prompt edges, and honest notices whenever earlier turns are missing.

*Verification status:* Empirical continuation quality on proprietary late-2026 Claude and Gemini models requires manual evaluation via `docs/EVALUATION.md` (**UNVERIFIED** offline).

### 2.6 Official Platform Migration Alternatives
As documented in `docs/RESEARCH-2026-12.md` (`blog.google`, `google.com`, `claude.com`), Gemini and Claude now offer native account-level memory import and asynchronous `.zip` export workflows. However, official memory imports compress chats into summaries (losing verbatim code blocks and turn-level detail), asynchronous ZIP exports incur delays and expiring links, and several features are gated by paid tier or region (excluding EEA/UK/CH or Workspace accounts).

### 2.7 Verification Rigor via Property-Based & Mutation Testing
Modern JavaScript testing practice (2025–2026; `stryker-mutator.io`, `fast-check.dev`) notes that line coverage alone overestimates confidence in decision-heavy verification logic. Combining generative property-based testing (`fast-check`) with mutation testing (`@stryker-mutator/vitest-runner`) exposes weak boundary assertions (`>` vs `>=`, missing root checks, swapped operands) and prevents silent regression of completeness guarantees.

## 3. Research Gap & Motivation for PHERO

Existing tools and platform features leave a clear three-way gap for users transferring live, complex conversations across AI providers:

1. **Unverified completeness:** Ad-hoc copy/paste and most community exporters either scrape only the currently virtualized DOM or assume API pagination succeeded when flags are absent, silently dropping earlier turns.
2. **Poor cross-provider handoff & continuation framing:** Official memory imports summarize rather than preserve verbatim code blocks and chronological history, while raw transcript dumps suffer from lost-in-the-middle drift and attachment failures when UIs evolve.
3. **Weak privacy guarantees:** Free consumer extensions routinely request broad permissions or transmit chat telemetry to external servers ("prompt poaching").

**PHERO addresses this gap** by combining:
- **Fail-closed completeness verification** (tri-state pagination proof, root-to-leaf parent-chain validation, optional legacy cross-check, SHA-256 hash-only reports, explicit `COMPLETE` / `PARTIAL` / `UNKNOWN` verdicts) guarded by property-based and mutation tests.
- **Resilient, local cross-provider handoff** (multi-part UTF-8-safe Markdown with YAML front matter and TOC, structured continuation prompts, `input → paste → drop → download` attach ladder, and offline `.zip`/`.json`/`.md` import).
- **Zero-backend, minimal-permission privacy** (no `"tabs"` permission, explicit 4-host allowlist, no remote code or analytics, ephemeral session/IDB storage with 30-minute hard cap, and automated zero-telemetry E2E verification).

## 4. References

- Chrome Developers (2025–2026). *Content scripts, Service worker lifecycle, `chrome.storage.session`, Permissions*. `https://developer.chrome.com/docs/extensions/` (and search summaries via `chrome.com`).
- CSO Online, Malwarebytes, MIT, AI Incident Database (2025–2026). *Urban VPN Proxy / browser extension AI chat prompt harvesting reports*. (`csoonline.com`, `malwarebytes.com`, `mit.edu`, `incidentdatabase.ai`; exact filing dates **UNVERIFIED**).
- `fast-check` maintainers (2025–2026). *Property-based testing framework for JavaScript/TypeScript*. `https://fast-check.dev/`.
- Liu, N. F. et al. (2023/2024, Stanford; cited in 2025–2026 analyses). *Lost in the Middle: How Language Models Use Long Contexts*. `stanford.edu` (2025–2026 multi-needle/handoff summaries via `openlayer.com`, `weaviate.io`, `openreview.net`).
- Playwright Team (2025–2026). *Chrome extensions, sharding, and CI testing*. `https://playwright.dev/`.
- Stryker Mutator Team (2025–2026). *StrykerJS & Vitest Runner*. `https://stryker-mutator.io/`.
- W3C (2023–2026). *Web Content Accessibility Guidelines (WCAG) 2.2*. `https://www.w3.org/TR/WCAG22/`.
- Internal PHERO research logs: `docs/RESEARCH-2026-12.md`, `docs/RESEARCH-VERIFY-2026-12.md`, `docs/RESEARCH-UI-2026-12.md`, `docs/RESEARCH-QUALITY-2026-12.md`.
