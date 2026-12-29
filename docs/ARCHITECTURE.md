# PHERO Architecture Diagrams

PHERO is a zero-backend Chrome Manifest V3 extension that transfers AI conversations between ChatGPT, Claude, and Gemini locally.

## 1. Component Diagram

```mermaid
flowchart LR
    Popup["Popup UI (React)"] <--> CS["Content Script (src/content/index.js)"]
    Pill["FloatingPill (Shadow DOM)"] <--> CS
    CS --> Registry["AdapterRegistry (ChatGPT / Claude / Gemini)"]
    Registry --> Adapters["Provider Adapters"]
    Adapters --> Core["Core Capture & Verification"]
    Adapters --> VerifierClient["verifier-client.js (IPC Slimmer)"]
    VerifierClient <--> BG["MV3 Service Worker (src/background/index.js)"]
    Core --> IO["Markdown / JSON / ZIP I/O"]
    IO --> Transport["Chunked Transport (<=512KB IPC)"]
    Transport <--> BG
    BG --> Verifier["completeness.js + verification-report.js"]
    BG --> Trace["trace-store.js (session)"]
    BG <--> IDB["IndexedDB (phero_handoff_db)"]
    BG <--> Session["chrome.storage.session"]
    BG --> Dest["Destination Tab (InjectionCoordinator)"]
    Dest --> Attach["file-attach.js (input -> paste -> drop -> download)"]
```

## 2. Capture State Machine

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> ApiV2: Capture started
    ApiV2 --> Verified: has_previous_page == false
    ApiV2 --> Cooldown: 429 / 5xx / Network (<=3 rounds, 60s)
    Cooldown --> ApiV2: Resume last good cursor
    Cooldown --> Legacy: Exhausted cooldown rounds
    Legacy --> Verified: Full tree returned
    Legacy --> IncrementalDOM: Legacy unavailable/partial
    IncrementalDOM --> Merged: Reached oldest API id or top+quiet
    Merged --> Verified: Re-run verifyCapture
    Verified --> Complete: All core checks pass
    Verified --> Partial: Any core check fails
    Verified --> Unknown: Missing proof metadata
    ApiV2 --> Cancelled: User AbortSignal
    Cooldown --> Cancelled: User AbortSignal
    IncrementalDOM --> Cancelled: User AbortSignal
```

## 3. Handoff Sequence & Fallback Chain

```mermaid
sequenceDiagram
    actor User
    participant Popup as Popup / FloatingPill
    participant CS as Content Script
    participant API as ChatGPT API v2
    participant Legacy as Legacy Mapping API
    participant DOM as Incremental DOM Scroll
    participant BG as Background SW + IDB
    participant Dest as Destination Tab

    User->>Popup: Capture & Choose Destination
    Popup->>CS: PHERO_CAPTURE_CONVERSATION
    CS->>API: Paginated fetch (8 retries, adaptive delay)
    alt API fails after retries
        CS->>API: Cooldown 60s x 3, resume last good cursor
        alt Still partial
            CS->>Legacy: GET /backend-api/conversation/{id}
            alt Still partial
                CS->>DOM: Jump-scroll, stop at oldest API id, merge
            end
        end
    end
    CS->>BG: PHERO_VERIFY_CAPTURE (slimmed chain, no bodies)
    BG->>BG: verifyCapture + SHA-256 report
    BG-->>CS: COMPLETE / PARTIAL / UNKNOWN + report
    Popup->>CS: PHERO_TRIGGER_HANDOFF
    CS->>BG: Stream .md chunks (<=512KB) to IDB + metadata to session
    BG->>Dest: Open tab & attach .md (input -> paste -> drop -> download)
    Dest->>User: Review attached file, then press Send
```

## 4. Import Flow

```mermaid
flowchart LR
    File["User File (.md / .json / .zip)"] --> Parser["conversation-io.js"]
    Parser --> List["Searchable Conversation List"]
    List --> Summary["CaptureSummaryCard (What gets sent)"]
    Summary --> Pipeline["Same Chunked Handoff Pipeline"]
```

## 5. Data Lifecycle

```mermaid
flowchart LR
    Active["Capture in Memory"] --> Staged["IndexedDB (chunks) + session storage (metadata)"]
    Staged --> Consumed["Destination Tab Attaches & Clears"]
    Staged --> Expired["TTL Expiry (5 min after dest load)"]
    Staged --> Startup["Browser Startup Purge"]
    Staged --> Manual["User: Clear all PHERO data now"]
```

## 6. Drift-Resilience & Diagnostics Flow

```mermaid
flowchart TD
    Load["Page Load (ChatGPT / Claude / Gemini)"] --> Health["checkSelectorHealth (no network)"]
    Health --> Config["Provider Config (config.js ordered fallbacks)"]
    Health --> Store["chrome.storage.local (phero_selector_health)"]
    Api["API Capture Response"] --> Guard["Schema Guard (schema-guard.js)"]
    Guard -->|"Valid"| Verify["Background Worker Verifier (completeness + SHA-256)"]
    Guard -->|"Missing fields"| Drift["ENDPOINT_CHANGED (missingFields[]) -> Offer Import"]
    Attach["Destination Attach"] -->|"Missing composer/fileInput"| Banner["Banner: Couldn't find attach button -> Download .md"]
    Store --> Report["Options -> Copy full test report (hashed URLs, zero text)"]
    Drift --> Report
    Banner --> Report
```

## 7. UI Layer, Design Tokens & Isolation (v0.6.0)

- **Single-source tokens (`src/ui/styles/tokens.css`)**: Defines spacing, radii, typography (`InterVariable`), motion (`120 ms` fast / `180 ms` base), elevation, and dark/light palettes tuned for WCAG AA (`>= 4.5:1` text contrast), plus `prefers-contrast: more` and `prefers-reduced-motion: reduce`.
- **Theme resolution (`src/ui/styles/theme.js`)**: Supports `'system'` (default), `'dark'`, and `'light'` stored in settings (`schemaVersion: 3` migration), applying `data-theme` on the popup root and Shadow DOM hosts with live OS-theme subscription.
- **Local variable font (`public/fonts/InterVariable-Latin.woff2`)**: Latin-only subset (`49,084 B`, OFL) served strictly from `dist/fonts/` to the popup (zero CDN requests, zero bloat in `dist/content.js`).
- **Shared primitives (`src/ui/components/primitives.jsx`)**: `Button`, `Card`, `Badge`, `ProgressBar`, `Disclosure`, and `Toast` shared across popup panels.
- **Shadow DOM isolation**: `FloatingPill`, `QuickSwitcher`, and destination banners import `tokens.css?inline` into their Shadow DOM root so host-page CSS cannot leak in or out.
- **Performance & accessibility**: `CaptureProgressPanel` and `CaptureSummaryCard` are memoized; non-urgent progress events are throttled to `<= 4/s` (`250 ms`) in both popup and pill; popup announces state changes via an `sr-only` `aria-live="polite"` region.
- **Visual baselines**: Committed dark/light screenshots for popup states (`idle`, `settings`, `capturing`, `complete`, `partial`, `error`) and the floating pill live under `tests/e2e/a11y-and-layout.spec.js-snapshots/`.
