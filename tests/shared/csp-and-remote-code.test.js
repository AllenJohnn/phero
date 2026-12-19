import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (/\.(js|jsx|html)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe('MV3 CSP & zero remote-code checks', () => {
  it('manifest.json uses strict extension_pages CSP and no unsafe directives', () => {
    const manifest = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'manifest.json'), 'utf8'));
    const csp = manifest.content_security_policy?.extension_pages || "script-src 'self'; object-src 'self'";
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toMatch(/https?:\/\//i);
    expect(manifest.manifest_version).toBe(3);
  });

  it('src/ contains no eval, new Function, or remote script loading', () => {
    const files = walkFiles(path.resolve(process.cwd(), 'src'));
    const violations = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (/\beval\s*\(/.test(content)) violations.push(`${file}: eval()`);
      if (/\bnew\s+Function\s*\(/.test(content)) violations.push(`${file}: new Function()`);
      if (/<script[^>]+src=["']https?:\/\//i.test(content)) violations.push(`${file}: remote <script>`);
      if (/importScripts\s*\(\s*["']https?:\/\//i.test(content)) violations.push(`${file}: remote importScripts`);
    }
    expect(violations).toEqual([]);
  });
});
