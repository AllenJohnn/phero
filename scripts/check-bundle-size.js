import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Baseline recorded after Task 6 (Round 2 start baseline was 259,334 bytes).
// Bumped from 1.10 to 1.15 after Part 0 live-bug fixes (overlap hash fallback, finish-early UI, unified selector configs, trace/report senders).
export const CONTENT_JS_BASELINE_BYTES = 288069;
export const MAX_GROWTH_MULTIPLIER = 1.15;
export const MAX_ALLOWED_BYTES = Math.floor(CONTENT_JS_BASELINE_BYTES * MAX_GROWTH_MULTIPLIER);

export const BUNDLE_BUDGETS = [
  {
    name: 'dist/content.js',
    find: distDir => path.join(distDir, 'content.js'),
    baseline: CONTENT_JS_BASELINE_BYTES,
    maxBytes: MAX_ALLOWED_BYTES
  },
  {
    name: 'dist/background.js',
    find: distDir => path.join(distDir, 'background.js'),
    baseline: 172800,
    maxBytes: 260000
  },
  {
    name: 'dist/assets/popup-*.js',
    find: distDir => {
      const assetsDir = path.join(distDir, 'assets');
      if (!fs.existsSync(assetsDir)) return null;
      const match = fs.readdirSync(assetsDir).find(f => /^popup-.*\.js$/.test(f));
      return match ? path.join(assetsDir, match) : null;
    },
    baseline: 341820,
    maxBytes: 420000
  }
];

function main() {
  const distDir = path.resolve(process.cwd(), 'dist');
  let failed = false;

  for (const budget of BUNDLE_BUDGETS) {
    const targetPath = budget.find(distDir);
    if (!targetPath || !fs.existsSync(targetPath)) {
      console.error(`${budget.name} not found. Run \`npm run build\` first.`);
      failed = true;
      continue;
    }

    const size = fs.statSync(targetPath).size;
    const pct = (((size - budget.baseline) / budget.baseline) * 100).toFixed(2);
    console.log(
      `${budget.name} size: ${size} bytes (baseline: ${budget.baseline} bytes, max: ${budget.maxBytes} bytes, diff: ${pct}%)`
    );

    if (size > budget.maxBytes) {
      console.error(
        `Bundle size check FAILED: ${budget.name} (${size} bytes) exceeds budget (${budget.maxBytes} bytes).`
      );
      failed = true;
    }
  }

  if (failed) {
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
