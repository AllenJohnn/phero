# Contributing to PHERO

## Branch & Commit Style
1. Work on focused changes targeting `main` with small, atomic commits.
2. Follow [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `perf:`, `test:`, `docs:`, `chore:`, `ci:`.
3. Add unit, property, or Playwright E2E tests for every fix or behavior change. If fixing a bug, write a failing test first.

## Required Checks
Before pushing or opening a PR, run:

```bash
npm run check:all   # ESLint + Vitest + Vite build + bundle-size gate + npm audit --omit=dev
npm run test:e2e    # Playwright MV3 extension E2E suite (use xvfb-run on Linux)
```

For targeted runs during development:

```bash
npm test            # Vitest unit, property, drift, and fuzz tests
npm run coverage    # Vitest with V8 coverage threshold gate
npm run check:size  # Verify content.js, background.js, and popup bundle budgets
npm run audit:prod  # Check production dependencies for known vulnerabilities
npm run lint        # ESLint checks (no-unused-vars, no-undef, eqeqeq)
```

## Privacy & Fixture Rules
- Never commit real chat transcripts, session tokens, cookies, or personal URLs.
- Use sanitized fixtures only (`node scripts/sanitize-sample.js`).
- Never introduce remote scripts, CDN fonts, analytics, or unnecessary extension permissions (`tabs`, `cookies`, `<all_urls>`).
- Never raise bundle-size budgets in `scripts/check-bundle-size.js` without explicit review.
