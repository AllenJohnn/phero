# PHERO Architecture

PHERO is a zero-backend Chrome Manifest V3 extension that captures AI conversations from ChatGPT, Claude, or Gemini and hands them off locally to another provider.

## 1. Component Diagram

```mermaid
flowchart LR
    Popup["Popup UI (React, lazy OptionsPanel)"] <--> CS["Content Script (src/content/index.js)"]
    Pill["FloatingPill (minimal Shadow DOM)"] --> CS
    CS --> Loader["content-adapters.js (lazy ES chunks)"]
    Loader --> Adapters["adapter-{chatgpt,claude,gemini}.js"]
    Adapters --> VerifierClient["verifier-client.js (IPC slimmer)"]
    VerifierClient <--> BG["MV3 Service Worker (src/background/index.js)"]
    BG --> Verifier["completeness.js + verification-report.js"]
    BG --> Render["markdown-renderer.js + provider-meta.js"]
    BG --> Trace["trace-store.js (session)"]
    BG <--> IDB["IndexedDB (phero_handoff_db)"]
    BG <--> Session["chrome.storage.session"]
    BG --> Dest["Destination Tab (InjectionCoordinator)"]
    Dest --> Attach["file-attach.js (input -> paste -> drop -> download)"]
```

## 2. Capture & Verification Flow

- **ChatGPT v2 (default fast path)**: Paginates `/backend-api/conversations/{id}` (60 s budget), renders continuity placeholders for every non-text shown turn, records truly empty text turns separately in `dropLedger`, and finishes immediately as `COMPLETE` (`Standard`) when `has_previous_page === false`, `tail == current_node`, IDs are unique, and count equals the sum of page sizes. `HEAD_IS_ROOT` and `CHAIN_INTEGRITY` are reported as `not_available` (v2 omits parent links).
- **Optional Deep verify**: Background legacy mapping ID comparison (15 s cap) triggered from **Details** (or Settings toggle). Never alters delivered messages and never downgrades `COMPLETE` unless legacy has messages v2 lacks.
- **Claude / Gemini**: Claude uses multi-org `/api/organizations` + tree API with DOM fallback. Gemini uses DOM scroll/load-more by default with optional `batchexecute` RPC fallback.
- **Popup UI (`src/ui/popup/`)**: Lazy-loads `OptionsPanel` and `ImportPanel` (`.md` / `.zip` reader reusing `markdown-renderer.js` constants and `launchPreparedHandoffViaBg` with a dependency-free ZIP decoder capped at 200 entries / 50 MB uncompressed).

## 3. Handoff Pipeline

1. Popup (`Alt+Shift+P`) or minimal `FloatingPill` triggers `executeHandoff` in `src/content/index.js`.
2. Background streams `.md` parts (`1.5 MB` default, `<= 512 KB` IPC chunks) into IndexedDB and stores tab-keyed metadata in `chrome.storage.session`.
3. Destination tab's `InjectionCoordinator` attaches `.md` file(s) (`input` → `paste` → `drop` → download fallback), inserts the continuation prompt, clears storage, and leaves sending to the user.
