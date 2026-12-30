import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Locked at v0.8.0 actual measured sizes + 5% ceiling.
export const CONTENT_JS_BASELINE_BYTES = 216368;
export const MAX_GROWTH_MULTIPLIER = 1.05;
export const MAX_ALLOWED_BYTES = Math.floor(CONTENT_JS_BASELINE_BYTES * MAX_GROWTH_MULTIPLIER);

function budget(name, find, baseline) {
  return {
    name,
    find,
    baseline,
    maxBytes: Math.floor(baseline * MAX_GROWTH_MULTIPLIER)
  };
}

export const BUNDLE_BUDGETS = [
  budget('dist/content.js', distDir => path.join(distDir, 'content.js'), CONTENT_JS_BASELINE_BYTES),
  budget('dist/background.js', distDir => path.join(distDir, 'background.js'), 86190),
  budget(
    'dist/assets/popup-*.js',
    distDir => {
      const assetsDir = path.join(distDir, 'assets');
      if (!fs.existsSync(assetsDir)) return null;
      const match = fs.readdirSync(assetsDir).find(f => /^popup-.*\.js$/.test(f));
      return match ? path.join(assetsDir, match) : null;
    },
    195622
  ),
  budget('dist/chunks/adapter-chatgpt.js', distDir => path.join(distDir, 'chunks', 'adapter-chatgpt.js'), 128325),
  budget('dist/chunks/adapter-claude.js', distDir => path.join(distDir, 'chunks', 'adapter-claude.js'), 64314),
  budget('dist/chunks/adapter-gemini.js', distDir => path.join(distDir, 'chunks', 'adapter-gemini.js'), 57742)
];

function main() {
  const distDir = path.resolve(process.cwd(), 'dist');
  let failed = false;

  for (const item of BUNDLE_BUDGETS) {
    const targetPath = item.find(distDir);
    if (!targetPath || !fs.existsSync(targetPath)) {
      console.error(`${item.name} not found. Run \`npm run build\` first.`);
      failed = true;
      continue;
    }

    const size = fs.statSync(targetPath).size;
    const pct = (((size - item.baseline) / item.baseline) * 100).toFixed(2);
    console.log(
      `${item.name} size: ${size} bytes (baseline: ${item.baseline} bytes, max: ${item.maxBytes} bytes, diff: ${pct}%)`
    );

    if (size > item.maxBytes) {
      console.error(
        `Bundle size check FAILED: ${item.name} (${size} bytes) exceeds budget (${item.maxBytes} bytes).`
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
