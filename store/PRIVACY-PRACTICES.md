# Chrome Web Store Privacy Practices Answers

- **Does the extension collect or transmit user data to developer servers?** No.
- **Data processed locally**: Conversation content temporarily staged in extension IndexedDB and `chrome.storage.session` only during an active user-initiated handoff; deleted after success, expiry (5 minutes after destination load), or browser startup.
- **Authentication info**: In-memory same-origin session token read transiently for ChatGPT API requests; never stored, never logged, never sent off-origin.
- **Remote code / eval**: None. All code is bundled locally via Vite.
- **Third-party analytics / telemetry**: None. Verified by Playwright E2E test (`tests/e2e/privacy-telemetry.spec.js`).
- **Clear data control**: Settings → Diagnostics → **Clear all PHERO data now**.
