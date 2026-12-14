#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeJsonSample } from '../src/shared/sample-sanitizer.js';

function main() {
  const args = process.argv.slice(2);
  if (args.length < 1 || args.includes('--help') || args.includes('-h')) {
    console.error('Usage: node scripts/sanitize-sample.js <input.json> [output.json]');
    process.exit(args.includes('--help') || args.includes('-h') ? 0 : 1);
  }

  const inputPath = path.resolve(process.cwd(), args[0]);
  if (!fs.existsSync(inputPath)) {
    console.error(`Input file not found: ${inputPath}`);
    process.exit(1);
  }

  let parsed;
  try {
    const raw = fs.readFileSync(inputPath, 'utf8');
    parsed = JSON.parse(raw);
  } catch (err) {
    console.error(`Failed to parse JSON: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  const sanitized = sanitizeJsonSample(parsed);
  const output = JSON.stringify(sanitized, null, 2) + '\n';

  if (args[1]) {
    const outputPath = path.resolve(process.cwd(), args[1]);
    fs.writeFileSync(outputPath, output, 'utf8');
  } else {
    process.stdout.write(output);
  }
}

main();
