#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Current dist/content.js baseline recorded after Task 6 (Round 2 start baseline was 259,334 bytes).
export const CONTENT_JS_BASELINE_BYTES = 288069;
export const MAX_GROWTH_MULTIPLIER = 1.20;
export const MAX_ALLOWED_BYTES = Math.floor(CONTENT_JS_BASELINE_BYTES * MAX_GROWTH_MULTIPLIER);

function main() {
  const targetPath = path.resolve(process.cwd(), 'dist', 'content.js');
  if (!fs.existsSync(targetPath)) {
    console.error('dist/content.js not found. Run `npm run build` first.');
    process.exit(1);
  }

  const size = fs.statSync(targetPath).size;
  const pct = (((size - CONTENT_JS_BASELINE_BYTES) / CONTENT_JS_BASELINE_BYTES) * 100).toFixed(2);
  console.log(
    `dist/content.js size: ${size} bytes (baseline: ${CONTENT_JS_BASELINE_BYTES} bytes, max +20%: ${MAX_ALLOWED_BYTES} bytes, diff: ${pct}%)`
  );

  if (size > MAX_ALLOWED_BYTES) {
    console.error(
      `Bundle size check FAILED: dist/content.js (${size} bytes) exceeds +20% ceiling (${MAX_ALLOWED_BYTES} bytes).`
    );
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
