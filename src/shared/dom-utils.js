export function convertTableToMarkdown(table) {
  const rows = Array.from(table.querySelectorAll('tr'));
  if (rows.length === 0) return '';
  const tableData = [];
  for (const row of rows) {
    const cells = Array.from(row.querySelectorAll('th, td')).map(cell => cell.textContent?.replace(/\|/g, '\\|').trim() || '');
    if (cells.length > 0) {
      tableData.push(cells);
    }
  }
  if (tableData.length === 0) return '';
  const columnCount = Math.max(...tableData.map(r => r.length));
  const normalized = tableData.map(row => {
    while (row.length < columnCount) row.push('');
    return row;
  });
  const headerRow = normalized[0];
  const headerLine = `| ${headerRow.join(' | ')} |`;
  const separatorLine = `| ${headerRow.map(() => '---').join(' | ')} |`;
  const bodyLines = normalized.slice(1).map(row => `| ${row.join(' | ')} |`);
  return [headerLine, separatorLine, ...bodyLines].join('\n');
}

const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIALOG',
  'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HGROUP', 'HR', 'LI',
  'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'UL'
]);

const DEFAULT_CODE_HEADER_SELECTORS = [
  '.code-block-decoration .code-lang',
  '.code-block-header span',
  '.language-header',
  'span.code-lang',
  '[data-testid="code-language"]'
];

function extractCodeBlock(container, codeHeaderSelectors) {
  const preEl = container.tagName === 'PRE' ? container : container.querySelector('pre');
  const codeEl = preEl?.querySelector('code') || container.querySelector('code') || (container.tagName === 'CODE' ? container : null);
  const codeTarget = codeEl || preEl || container;
  const codeText = codeTarget.textContent || '';

  let language = '';
  const classCandidates = [codeEl?.className, preEl?.className, container.className];
  for (const cls of classCandidates) {
    if (typeof cls === 'string' && cls) {
      const langMatch = cls.match(/language-([a-zA-Z0-9_-]+)/);
      if (langMatch) {
        language = langMatch[1];
        break;
      }
    }
  }
  if (!language) {
    language = container.getAttribute('data-language') || codeEl?.getAttribute('data-language') || '';
  }
  if (!language) {
    for (const sel of codeHeaderSelectors) {
      const headerEl = container.querySelector(sel);
      if (headerEl?.textContent) {
        const langText = headerEl.textContent.trim().toLowerCase();
        if (langText && !langText.includes('copy') && langText.length < 30) {
          language = langText;
          break;
        }
      }
    }
  }
  return {
    type: 'code',
    language,
    code: codeText.trim()
  };
}

export function extractOrderedContentBlocks(rootEl, options = {}) {
  if (!rootEl) return [];
  const {
    noiseSelector = '',
    artifactSelector = '',
    extractArtifact = null,
    codeContainerSelector = 'pre',
    codeHeaderSelectors = DEFAULT_CODE_HEADER_SELECTORS,
    fileSelector = ''
  } = options;

  const specialParts = [codeContainerSelector, 'table', 'img'];
  if (artifactSelector) specialParts.push(artifactSelector);
  if (fileSelector) specialParts.push(fileSelector);
  const specialSelector = specialParts.filter(Boolean).join(', ');

  const rawBlocks = [];
  let inlineText = '';

  const flushInlineText = () => {
    const trimmed = inlineText.replace(/\s+/g, ' ').trim();
    inlineText = '';
    if (!trimmed) return;
    const prev = rawBlocks[rawBlocks.length - 1];
    if (prev && prev.type === 'text' && !prev._standalone) {
      prev.text = `${prev.text}\n\n${trimmed}`;
    } else {
      rawBlocks.push({ type: 'text', text: trimmed, _standalone: false });
    }
  };

  const hasSpecialOrBlockChild = el => {
    if (specialSelector && el.querySelector(specialSelector)) return true;
    for (const desc of Array.from(el.querySelectorAll('*'))) {
      if (BLOCK_TAGS.has(desc.tagName)) return true;
    }
    return false;
  };

  const walk = node => {
    if (node.nodeType === 3) {
      inlineText += node.textContent || '';
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node;

    if (noiseSelector && el.matches(noiseSelector)) return;

    if (artifactSelector && el.matches(artifactSelector)) {
      flushInlineText();
      const art = extractArtifact ? extractArtifact(el) : null;
      if (art) rawBlocks.push({ ...art, _standalone: true });
      return;
    }

    if (fileSelector && el.matches(fileSelector)) {
      flushInlineText();
      const nameEl = el.querySelector('[data-testid="file-name"], .file-name');
      const name = (nameEl ? nameEl.textContent : el.textContent)?.trim() || 'attached_file';
      rawBlocks.push({ type: 'file', name, _standalone: true });
      return;
    }

    if (el.tagName === 'IMG') {
      flushInlineText();
      const src = el.getAttribute('src');
      if (src && !src.startsWith('data:image/svg+xml')) {
        rawBlocks.push({
          type: 'image',
          url: src,
          alt: el.getAttribute('alt') || undefined,
          _standalone: true
        });
      }
      return;
    }

    if (codeContainerSelector && el.matches(codeContainerSelector)) {
      flushInlineText();
      const codeBlock = extractCodeBlock(el, codeHeaderSelectors);
      if (codeBlock.code) {
        rawBlocks.push({ ...codeBlock, _standalone: true });
      }
      return;
    }

    if (el.tagName === 'TABLE') {
      flushInlineText();
      const md = convertTableToMarkdown(el);
      if (md) {
        rawBlocks.push({ type: 'text', text: md, _standalone: true });
      }
      return;
    }

    if (!hasSpecialOrBlockChild(el)) {
      const clone = el.cloneNode(true);
      if (noiseSelector) {
        clone.querySelectorAll(noiseSelector).forEach(n => n.remove());
      }
      const text = clone.textContent || '';
      if (BLOCK_TAGS.has(el.tagName)) {
        flushInlineText();
        inlineText = text;
        flushInlineText();
      } else {
        inlineText += text;
      }
      return;
    }

    const isBlock = BLOCK_TAGS.has(el.tagName);
    if (isBlock) flushInlineText();
    for (const child of Array.from(el.childNodes)) {
      walk(child);
    }
    if (isBlock) flushInlineText();
  };

  for (const child of Array.from(rootEl.childNodes)) {
    walk(child);
  }
  flushInlineText();

  const blocks = rawBlocks.map(({ _standalone, ...rest }) => rest);
  if (blocks.length === 0) {
    const clone = rootEl.cloneNode(true);
    if (noiseSelector) {
      clone.querySelectorAll(noiseSelector).forEach(n => n.remove());
    }
    const fallbackText = clone.textContent?.trim() || '';
    if (fallbackText) {
      blocks.push({ type: 'text', text: fallbackText });
    }
  }
  return blocks;
}
