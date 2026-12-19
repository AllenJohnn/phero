# PHERO Architecture & Verification Flow

PHERO runs entirely inside the browser as a Chrome Manifest V3 extension with zero backend servers and zero third-party telemetry.

## Completeness Verification & Fallback Chain

The diagram below shows how ChatGPT captures proceed from the primary v2 flat API through schema validation, completeness verification, legacy mapping fallback, DOM scroll merging, and final re-verification before packaging Markdown for handoff.

```mermaid
sequenceDiagram
    actor User
    participant Popup as Popup / FloatingPill
    participant CS as Content Script (extractor.js)
    participant API as ChatGPT API v2
    participant Legacy as ChatGPT Legacy Mapping
    participant DOM as DOM Scroll Engine
    participant Verifier as verifyCapture + Report

    User->>Popup: Capture & Choose Destination
    Popup->>CS: PHERO_CAPTURE_CONVERSATION
    CS->>API: GET /api/auth/session (in-memory token)
    CS->>API: GET /backend-api/conversations/{id} (paginated)
    API-->>CS: messages[], current_node, page_info
    CS->>CS: validateChatGPTApiResponse (schema-guard)
    CS->>Verifier: verifyCapture(checks a-g) + SHA-256 report

    alt status == COMPLETE
        Verifier-->>CS: COMPLETE + verificationReport
    else status == PARTIAL (not AUTH_EXPIRED)
        CS->>CS: savePartialCaptureResume (10-min tab cache)
        CS->>Legacy: GET /backend-api/conversation/{id}
        Legacy-->>CS: mapping tree + current_node
        CS->>Verifier: verifyCapture(active branch)
        alt still PARTIAL and DOM available
            CS->>DOM: Scroll to top, hydrate virtualized turns
            DOM-->>CS: domMessages[]
            CS->>CS: mergeApiAndDomMessages (by ID / overlap)
            CS->>Verifier: Re-run verifyCapture on merged chain + methodRanges
        end
    end

    Verifier-->>Popup: status, checks[], roleCounts, verificationReport
    Popup->>User: CaptureSummaryCard (COMPLETE / PARTIAL / UNKNOWN)
```

## Key Subsystems

- **Capture Orchestration**: `src/core/capture/` standardizes the result contract (`COMPLETE`, `PARTIAL`, `UNKNOWN`), scroll orchestration, and deduplication.
- **Completeness Proof**: `src/adapters/chatgpt/completeness.js` evaluates checks a–g independently (`PAGINATION_END`, `HEAD_IS_ROOT`, `TAIL_IS_CURRENT`, `CHAIN_INTEGRITY`, `NO_DUPLICATES`, `ORDER`, `CURSOR_PROGRESS`, `COUNT_CONSISTENCY`).
- **Verification Report & Export Verifier**: `src/adapters/chatgpt/verification-report.js` hashes message IDs with SHA-256; `scripts/verify-against-export.mjs` compares that report against an official ChatGPT `conversations.json` / `.zip` export offline.
- **Chunked Transfer**: `src/core/storage/handoff-idb.js` and `src/core/storage/handoff-transport.js` stream multi-part `.md` payloads in `<= 512 KB` IPC chunks while keeping `chrome.storage.session` metadata tiny and resilient to MV3 service worker restarts.
- **Injection & Error Recovery**: `src/content/injection-coordinator.js` enforces 30s timeouts on chunk fetch and attachment, verifies prompt placement by normalized prefix match, and always replaces the loading banner with a warning banner and download/copy fallback on error.
