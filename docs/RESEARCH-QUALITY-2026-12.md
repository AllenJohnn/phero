# PHERO Quality, Performance, Security & CI Research (December 2026)

Decisions driving the v0.7.0 hardening cycle across testing depth (Part A), size/speed optimization (Part B), security/privacy (Part C), CI/repo quality (Part D), and continuation evaluation (Part E).

## 1. Chrome MV3 Content-Script Size, Performance & Lazy Loading

**Findings (2025–2026):**
- Statically declared content scripts are parsed and executed on every matching host even with `run_at: "document_idle"`, delaying interactivity when heavy frameworks or unused provider adapters are bundled together ([Chrome Developers — Content Scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts), search summary via `vertexaisearch` redirect citing `dev.to`, `chrome.com`, `microsoft.com`).
- Two-tier MV3 loading keeps initial injection tiny: either (a) **host-scoped manifest entries** so each AI host loads only its own adapter, or (b) a thin loader plus **dynamic `import(chrome.runtime.getURL(...))`** with chunks listed in `web_accessible_resources` (or `chrome.scripting.executeScript` for click-triggered UI).
- Unbounded `MutationObserver` callbacks and tight `setInterval` polls are a top cause of main-thread jank; debounce structural observers and stop all timers/observers once capture finishes or cancels.

**Decisions for PHERO (Part B):**
- Split `content.js` by host in `vite.config.js` / `manifest.json`? Wait—hard constraint requires keeping `dist/content.js` budget (`<= 331,279 B`, goal `<= 300,000 B`) with one injection per host and zero behavior change. We will analyze bundle contents first, move rarely used diagnostics/export/DOM-fallback modules behind lazy/dynamic boundaries or per-host entries, and ensure `dist/content.js` stays well under `300,000 B`.
- Add an E2E assertion verifying timers/observers are cleaned up on Cancel, Finish now, and completion (B5).

## 2. Property-Based & Mutation Testing in JS (`fast-check` + Stryker + Vitest)

**Findings (2025–2026):**
- Line/branch coverage alone misses boundary bugs (`>` vs `>=`, missing root checks, swapped operands) where tests execute code without asserting invariants ([StrykerJS Vitest Runner docs](https://stryker-mutator.io/), [`fast-check` docs](https://fast-check.dev/), search summary citing `stryker-mutator.io`, `npmjs.com`, `fast-check.dev`).
- Pairing **`fast-check`** (generative shrinking over randomized edge cases) with **`@stryker-mutator/vitest-runner`** (automated mutant injection using `coverageAnalysis: "perTest"` / `--related`) systematically kills operator/condition mutants in core verification logic.
- Scoping Stryker strictly to high-risk decision modules (`completeness.js`, `api-pagination.js`, `role-counts.js`) keeps mutation runs fast and actionable.

**Decisions for PHERO (Part A):**
- Raise Vitest coverage threshold gate to at least current actual line coverage across `src/` (never lower) after closing gaps in files under 70% (A1).
- Expand `fast-check` property suites (A2) for markdown render/split, completeness verdict invariants, mapping/parent-chain walks, and handoff 30-min TTL cap.
- Configure Stryker with `@stryker-mutator/vitest-runner` scoped to `completeness.js`, `api-pagination.js`, and `role-counts.js` (A3), killing surviving decision mutants or documenting equivalent mutants in `docs/TESTING.md`.

## 3. Playwright for Chrome Extensions in CI

**Findings (2025–2026):**
- MV3 extension testing requires `chromium.launchPersistentContext` with `--load-extension` / `--disable-extensions-except` and a virtual display (`xvfb-run --auto-servernum`) on Linux CI, since UI popups and service workers are most stable under a display server ([Playwright docs](https://playwright.dev/), search summary citing `playwright.dev`, `testdino.com`, `tothenew.com`).
- Official `mcr.microsoft.com/playwright` Docker images ship Chromium + `xvfb` dependencies pre-installed; `npm` caching + `npx playwright install --with-deps chromium` work reliably on GitHub Actions `ubuntu-latest`.
- Large suites scale via matrix `--shard=i/N` with `reporter: 'blob'` and `merge-reports` (note: current PHERO E2E suite is ~30 tests / ~2 min, so a single Ubuntu job keeps CI simple today; sharding is documented as the scale-up path).
- **UNVERIFIED:** Exact current `mcr.microsoft.com/playwright` image tag compatibility with Playwright `1.65.2` (must be confirmed on Linux CI when promoting baselines).

**Decisions for PHERO (Part D):**
- Add `.github/workflows/ci.yml` running `npm ci`, lint, `npm test`, build, bundle-size check, Chromium install, and `xvfb-run --auto-servernum npm run test:e2e`, uploading traces/screenshots on failure.
- Add a separate CI job that regenerates Linux visual baselines as an uploaded artifact (no auto-commit), keeping `PHERO_VISUAL_BASELINE_PLATFORM` documented in `docs/TESTING.md`.

## 4. ChatGPT / Claude / Gemini DOM & Endpoint Drift Handling

**Findings (2025–2026):**
- AI web UIs frequently rotate obfuscated CSS module classes, virtualize turn containers, and modify internal API pagination/cursor fields.
- Resilient extraction combines: (1) semantic/data-attribute/ARIA selector cascades ordered by stability before class-hash fallbacks, (2) structural alternation & layout heuristics, (3) API-primary capture with schema/cursor adaptation and fallback to DOM scrolling, and (4) explicit selector-health reporting so drift degrades loudly rather than silently producing a false `COMPLETE` (search summary citing `exa.ai`, `firecrawl.dev`).
- **UNVERIFIED:** Specific live 2026 DOM selectors/endpoints for ChatGPT, Claude, and Gemini cannot be confirmed offline from this repo environment and remain covered by manual live QA (`MANUAL_QA.md`).

**Decisions for PHERO (Part A5 & B4):**
- Add drift test fixtures (renamed composer, new file input, missing turn container) verifying `selector-health` diagnostics and the `input -> paste -> drop -> download` fallback ladder.
- Shorten common attach-failure latency (short chip polling, immediate bail when file input is absent) while keeping the 6 s ceiling for slow chips.

## 5. Browser-Extension Chat-Data Privacy Threats ("Prompt Poaching")

**Findings (2025–2026):**
- The **Urban VPN Proxy** incident (reported late 2025 by Koi Security / covered by CSO Online, Malwarebytes, MIT, AI Incident Database) demonstrated that popular browser extensions—even those with Chrome Web Store "Featured" badges—injected scripts into ChatGPT, Claude, Gemini, Copilot, Perplexity, DeepSeek, Grok, and Meta AI to harvest full user prompts and AI responses independently of the VPN toggle (search summary citing `csoonline.com`, `malwarebytes.com`, `incidentdatabase.ai`, `mit.edu`).
- Users routinely paste PII, source code, and corporate secrets into AI chats, making extension-side prompt interception and third-party telemetry severe risks.
- **UNVERIFIED:** Exact disclosure dates and settlement/CWS removal status of individual Urban VPN variants were not independently fetched from primary legal filings.

**Decisions for PHERO (Part C):**
- Produce a code-verified `docs/THREAT-MODEL.md` mapping assets, trust boundaries, attackers, mitigations (`file:line` verified), and residual risks.
- Add automated privacy tests asserting: zero auth token/cookie/`Authorization` persistence in storage/logs/trace/reports/markdown, zero chat-text logging with debug off, markdown escaping for front-matter/prompt-injection lookalikes, and `textContent`-only banner rendering.
- Enforce `npm run audit:prod` (0 prod vulns) and remove unused deps/exports.

## 6. Long-Context Continuation Quality ("Lost in the Middle")

**Findings (2025–2026):**
- Attention in long-context transformers exhibits a U-shaped curve: facts at the beginning and end are recalled reliably while mid-conversation constraints, preferences, and multi-needle states degrade ("Lost in the Middle", Liu et al., Stanford; search summary citing `stanford.edu`, `openlayer.com`, `weaviate.io`, `openreview.net`).
- Raw concatenation of very long histories risks entity drift, tone shift, and hallucinated continuity across handoffs; structuring prompts (preserving explicit ordering, surfacing key metadata/recent context at edges, and splitting into bounded parts with TOC/continuation instructions) improves reliability.
- **UNVERIFIED:** Exact multi-turn continuation scores on proprietary late-2026 Claude/Gemini models require manual live testing with `docs/EVALUATION.md`.

**Decisions for PHERO (Part E):**
- Build an offline continuation evaluation harness (`scripts/eval-continuation.mjs`) computing message coverage, order preservation, key-entity recall against ground truth, and token estimates per part.
- Synthesize this research and earlier `docs/RESEARCH-*.md` files into `docs/LITERATURE-REVIEW.md` with a clear gap statement motivating PHERO.
