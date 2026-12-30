import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('Release version consistency', () => {
  it('keeps package.json, manifest.json, and README.md on the exact same version', () => {
    const root = process.cwd();
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
    const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');

    expect(manifest.version).toBe(pkg.version);
    expect(readme).toContain(`(v${pkg.version})`);
  });
});
