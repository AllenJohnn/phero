import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'src');
const TESTS_DIR = path.join(ROOT, 'tests');

const TEST_HELPER_FILES = new Set([
  // Kept solely so existing handoff/integration test suites remain unchanged
  'src/adapters/registry.js'
]);

const ENTRY_FILES = [
  'src/background/index.js',
  'src/content/index.js',
  'src/ui/popup/main.jsx',
  'src/adapters/chatgpt/index.js',
  'src/adapters/claude/index.js',
  'src/adapters/gemini/index.js'
].map(p => path.resolve(ROOT, p));

function walkJs(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJs(full));
    else if (/\.(js|jsx)$/.test(entry.name)) out.push(path.resolve(full));
  }
  return out;
}

function resolveImport(fromFile, spec) {
  let base;
  if (spec.startsWith('@/')) {
    base = path.resolve(SRC_DIR, spec.slice(2));
  } else if (spec.startsWith('.')) {
    base = path.resolve(path.dirname(fromFile), spec);
  } else {
    return null;
  }
  const clean = base.replace(/\?.*$/, '');
  for (const candidate of [clean, `${clean}.js`, `${clean}.jsx`, path.join(clean, 'index.js'), path.join(clean, 'index.jsx')]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return path.resolve(candidate);
    }
  }
  return null;
}

function extractImports(source) {
  const specs = new Set();
  const re = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = re.exec(source)) !== null) {
    specs.add(m[1] || m[2]);
  }
  return Array.from(specs);
}

function extractExports(source) {
  const syms = [];
  const re = /^export\s+(?:async\s+)?(?:function\*?\s+|const\s+|let\s+|class\s+)([A-Za-z0-9_]+)/gm;
  let m;
  while ((m = re.exec(source)) !== null) {
    syms.push(m[1]);
  }
  return syms;
}

function main() {
  const srcFiles = walkJs(SRC_DIR);
  const testFiles = walkJs(TESTS_DIR);
  const srcText = new Map(srcFiles.map(f => [f, fs.readFileSync(f, 'utf8')]));
  const testText = testFiles.map(f => fs.readFileSync(f, 'utf8')).join('\n');

  // 1. Reachability from real shipped entry points
  const reachable = new Set();
  const queue = ENTRY_FILES.filter(f => fs.existsSync(f));
  while (queue.length > 0) {
    const file = queue.pop();
    if (reachable.has(file)) continue;
    reachable.add(file);
    const text = srcText.get(file);
    if (!text) continue;
    for (const spec of extractImports(text)) {
      const target = resolveImport(file, spec);
      if (target && !reachable.has(target)) queue.push(target);
    }
  }

  const unusedFiles = srcFiles
    .filter(f => !reachable.has(f) && !TEST_HELPER_FILES.has(path.relative(ROOT, f).replace(/\\/g, '/')))
    .map(f => path.relative(ROOT, f).replace(/\\/g, '/'));

  // 2. Unused exports (not referenced by any other src file or any test file)
  const unusedExports = [];
  for (const [file, text] of srcText.entries()) {
    const others = [...srcText.entries()]
      .filter(([k]) => k !== file)
      .map(([, v]) => v)
      .join('\n');
    for (const sym of extractExports(text)) {
      const re = new RegExp(`\\b${sym}\\b`);
      if (!re.test(others) && !re.test(testText)) {
        unusedExports.push(`${path.relative(ROOT, file).replace(/\\/g, '/')}: ${sym}`);
      }
    }
  }

  if (unusedFiles.length > 0 || unusedExports.length > 0) {
    if (unusedFiles.length > 0) {
      console.error('Unused files (unreachable from entry points):');
      for (const f of unusedFiles) console.error(`  - ${f}`);
    }
    if (unusedExports.length > 0) {
      console.error('Unused exports (not imported anywhere in src/ or tests/):');
      for (const e of unusedExports) console.error(`  - ${e}`);
    }
    process.exit(1);
  }

  const reachableJs = srcFiles.filter(f => reachable.has(f)).length;
  console.log(`Dead code check PASSED: ${reachableJs}/${srcFiles.length} src files reachable, 0 dead exports.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
