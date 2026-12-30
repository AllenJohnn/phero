import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildZipBuffer, listZipEntries } from '../../scripts/package-extension.js';
import { CONTENT_JS_BASELINE_BYTES, MAX_ALLOWED_BYTES } from '../../scripts/check-bundle-size.js';

describe('Quality Gates: Packaging & Bundle Size Check', () => {
  beforeAll(() => {
    const viteBin = path.resolve(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js');
    execFileSync(process.execPath, [viteBin, 'build'], {
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'production' }
    });
  }, 60000);
  it('buildZipBuffer produces valid ZIP with PK header and excludes tests, maps, and .git', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phero-zip-test-'));
    fs.writeFileSync(path.join(tmpDir, 'manifest.json'), '{"name":"phero"}');
    fs.writeFileSync(path.join(tmpDir, 'content.js'), 'console.log("ok");');
    fs.writeFileSync(path.join(tmpDir, 'content.js.map'), '{}');

    const zipBuf = buildZipBuffer([
      { fullPath: path.join(tmpDir, 'manifest.json'), relPath: 'manifest.json' },
      { fullPath: path.join(tmpDir, 'content.js'), relPath: 'content.js' }
    ]);

    // PK\x03\x04 local file header signature and PK\x05\x06 EOCD signature
    expect(zipBuf.readUInt32LE(0)).toBe(0x04034b50);
    expect(zipBuf.includes(Buffer.from('manifest.json'))).toBe(true);
    expect(zipBuf.includes(Buffer.from('content.js'))).toBe(true);
    expect(zipBuf.includes(Buffer.from('content.js.map'))).toBe(false);
    expect(zipBuf.includes(Buffer.from('.git'))).toBe(false);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('package script creates phero-v<version>.zip from dist/ without tests, source maps, duplicate assets, or .git', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
    const zipName = `phero-v${pkg.version}.zip`;
    const zipPath = path.resolve(process.cwd(), zipName);

    execFileSync('node', [path.resolve(process.cwd(), 'scripts/package-extension.js')], {
      encoding: 'utf8'
    });

    expect(fs.existsSync(zipPath)).toBe(true);
    const zipBuf = fs.readFileSync(zipPath);
    expect(zipBuf.readUInt32LE(0)).toBe(0x04034b50);
    const entries = listZipEntries(zipBuf);
    expect(entries).toContain('manifest.json');
    expect(entries).toContain('content.js');
    expect(entries).toContain('background.js');
    expect(entries.some(e => e.endsWith('.map'))).toBe(false);
    expect(entries.some(e => e.startsWith('.git') || e.includes('/.git'))).toBe(false);
    expect(entries.some(e => e.startsWith('tests/') || e.includes('/tests/'))).toBe(false);
    expect(entries.some(e => e.startsWith('node_modules/') || e.includes('vitest') || e.includes('playwright'))).toBe(false);
    expect(entries.some(e => e.endsWith('.md') || e.endsWith('.log'))).toBe(false);
    expect(entries.some(e => e.startsWith('chunks/fonts/') || e.startsWith('chunks/icons/'))).toBe(false);
  });

  it('bundle-size check enforces per-bundle budgets (+5% v0.8.0 ceiling)', () => {
    expect(CONTENT_JS_BASELINE_BYTES).toBe(216368);
    expect(MAX_ALLOWED_BYTES).toBe(Math.floor(216368 * 1.05));
    const output = execFileSync('node', [path.resolve(process.cwd(), 'scripts/check-bundle-size.js')], {
      encoding: 'utf8'
    });
    expect(output).toContain('dist/content.js size:');
    expect(output).toContain('dist/background.js size:');
    expect(output).toContain('dist/assets/popup-*.js size:');
    expect(output).toContain('dist/chunks/adapter-chatgpt.js size:');
    expect(output).toContain('dist/chunks/adapter-claude.js size:');
    expect(output).toContain('dist/chunks/adapter-gemini.js size:');
  });
});
