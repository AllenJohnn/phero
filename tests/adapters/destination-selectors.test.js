import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import fs from 'fs';
import path from 'path';
import { CLAUDE_ATTACHMENT_CONFIG } from '@/adapters/claude/selectors.js';
import { GEMINI_ATTACHMENT_CONFIG } from '@/adapters/gemini/selectors.js';
import { CHATGPT_ATTACHMENT_CONFIG } from '@/adapters/chatgpt/selectors.js';

describe('Destination Attachment Selector Lists', () => {
  it('matches Claude composer and dropzone in claude-sample.html', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../fixtures/claude-sample.html'), 'utf-8');
    const doc = new JSDOM(html).window.document;

    const composer = CLAUDE_ATTACHMENT_CONFIG.composerSelectors
      .map(s => doc.querySelector(s))
      .find(Boolean);
    expect(composer).not.toBeNull();
    expect(composer.classList.contains('ProseMirror')).toBe(true);

    const dropzone = CLAUDE_ATTACHMENT_CONFIG.dropzoneSelectors
      .map(s => doc.querySelector(s))
      .find(Boolean);
    expect(dropzone).not.toBeNull();
  });

  it('matches Gemini composer and dropzone in gemini-sample.html', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../fixtures/gemini-sample.html'), 'utf-8');
    const doc = new JSDOM(html).window.document;

    const composer = GEMINI_ATTACHMENT_CONFIG.composerSelectors
      .map(s => doc.querySelector(s))
      .find(Boolean);
    expect(composer).not.toBeNull();
    expect(composer.classList.contains('ql-editor')).toBe(true);

    const dropzone = GEMINI_ATTACHMENT_CONFIG.dropzoneSelectors
      .map(s => doc.querySelector(s))
      .find(Boolean);
    expect(dropzone).not.toBeNull();
  });

  it('exports non-empty selector arrays for ChatGPT, Claude, and Gemini', () => {
    for (const cfg of [CLAUDE_ATTACHMENT_CONFIG, GEMINI_ATTACHMENT_CONFIG, CHATGPT_ATTACHMENT_CONFIG]) {
      expect(cfg.fileInputSelectors.length).toBeGreaterThan(0);
      expect(cfg.attachButtonSelectors.length).toBeGreaterThan(0);
      expect(cfg.chipSelectors.length).toBeGreaterThan(0);
      expect(cfg.dropzoneSelectors.length).toBeGreaterThan(0);
    }
  });
});
