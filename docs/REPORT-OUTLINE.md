# MCA Final Report Outline — PHERO

| Chapter | Key Topics | Repository Evidence |
| --- | --- | --- |
| 1. Introduction | Problem of context loss across AI assistants, objectives, scope | [README.md](../README.md), [CHANGELOG.md](../CHANGELOG.md) |
| 2. Literature Survey | Browser extensions (MV3), context window limits, virtualized DOM challenges, data portability | [docs/LIMITATIONS.md](./LIMITATIONS.md), [PRIVACY.md](../PRIVACY.md) |
| 3. System Analysis | Existing manual copy-paste pain points, rate limiting, partial history failure modes | [AGY_LOG.md](../AGY_LOG.md), [docs/EVALUATION.md](./EVALUATION.md) |
| 4. Requirements | Functional (6-way handoff, verification, import/export) & non-functional (privacy, perf, a11y) | [manifest.json](../manifest.json), [store/LISTING.md](../store/LISTING.md), [store/PERMISSIONS.md](../store/PERMISSIONS.md) |
| 5. System Design (UML) | Component diagram, capture state machine, handoff sequence, fallback chain, data lifecycle | [docs/ARCHITECTURE.md](./ARCHITECTURE.md) |
| 6. Implementation | Adapters, `verifyCapture`, SHA-256 report, chunked IDB transport, resilient backoff, import/export | `src/adapters/`, `src/core/`, `src/background/`, `src/content/`, `src/ui/` |
| 7. Testing & Evaluation | Unit/component/E2E pyramid, 100–5,000 msg stress matrix, export comparator, 5k perf benchmark | [docs/TESTING.md](./TESTING.md), [docs/EVALUATION.md](./EVALUATION.md), `scripts/eval-matrix.mjs`, `scripts/verify-against-export.mjs` |
| 8. Results | Verification pass rates, bundle-size control, zero-telemetry proof, live-chat verification table | [docs/EVALUATION.md](./EVALUATION.md), [docs/VERIFY-COMPLETENESS.md](./VERIFY-COMPLETENESS.md) |
| 9. Ethics & Privacy | Least-privilege permissions, local-only processing, token redaction, ToS considerations, no auto-send | [PRIVACY.md](../PRIVACY.md), [SECURITY.md](../SECURITY.md), `tests/e2e/privacy-telemetry.spec.js` |
| 10. Conclusion & Future Work | Contributions, limitations, roadmap (WXT/CRXJS migration, Side Panel, official importers) | [docs/LIMITATIONS.md](./LIMITATIONS.md), [CHANGELOG.md](../CHANGELOG.md) |
