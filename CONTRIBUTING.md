# Contributing to PHERO

1. Branch from `main` (or submit focused PRs against `main`).
2. Keep changes small and add unit or Playwright E2E tests for every fix or feature.
3. Run the full verification gate before opening a PR:
   ```bash
   npm run check
   npm run test:e2e
   ```
4. Never commit real chat transcripts, session tokens, or cookies. Use sanitized fixtures only (`scripts/sanitize-sample.js`).
