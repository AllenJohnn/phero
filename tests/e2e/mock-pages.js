/**
 * Sanitised mock HTML page builders for Playwright extension E2E tests.
 */

export function buildChatGptApiPageHtml({ title = 'Paginated E2E Chat' } = {}) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${title} | ChatGPT</title>
</head>
<body>
  <main style="height: 600px; overflow-y: auto;">
    <article data-testid="conversation-turn-1" data-turn-id="msg-last">
      <div data-message-author-role="assistant">
        <div class="markdown"><p>Preview turn while API handles full history.</p></div>
      </div>
    </article>
  </main>
  <form>
    <div id="prompt-textarea" contenteditable="true"></div>
    <button data-testid="send-button" type="button">Send</button>
  </form>
</body>
</html>`;
}

export function buildChatGptDomPageHtml({
  mode = 'virtualized', // 'virtualized' | 'lazy_no_spinner' | 'column_reverse' | 'repeated_no_ids'
  totalMessages = 20,
  windowSize = 6,
  stepSize = 4,
  delayMs = 0,
  title = 'DOM Fallback E2E Chat'
} = {}) {
  const isReverse = mode === 'column_reverse';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${title} | ChatGPT</title>
  <style>
    html, body { margin: 0; padding: 0; font-family: sans-serif; }
    #scroller {
      height: 420px;
      overflow-y: auto;
      display: flex;
      flex-direction: ${isReverse ? 'column-reverse' : 'column'};
      gap: 12px;
      padding: 12px;
      border: 1px solid #333;
    }
    .turn {
      min-height: 90px;
      padding: 10px;
      border: 1px solid #ccc;
    }
  </style>
</head>
<body>
  <div id="scroller"></div>
  <form>
    <div id="prompt-textarea" contenteditable="true"></div>
    <button data-testid="send-button" type="button">Send</button>
  </form>
  <script>
    (function() {
      const MODE = ${JSON.stringify(mode)};
      const TOTAL = ${Number(totalMessages)};
      const WINDOW = ${Number(windowSize)};
      const STEP = ${Number(stepSize)};
      const DELAY_MS = ${Number(delayMs)};
      const IS_REVERSE = ${JSON.stringify(isReverse)};

      const scroller = document.getElementById('scroller');
      const allTurns = [];
      for (let i = 0; i < TOTAL; i++) {
        const role = i % 2 === 0 ? 'user' : 'assistant';
        let text;
        if (MODE === 'repeated_no_ids' && role === 'user') {
          text = 'continue';
        } else if (i === 0) {
          text = 'SENTINEL_FIRST_MESSAGE_0001 ' + role;
        } else {
          text = 'Message #' + i + ' (' + role + ')';
        }
        allTurns.push({ index: i, role, text });
      }

      let endIdx = TOTAL;
      let startIdx = Math.max(0, TOTAL - WINDOW);
      let loadingPending = false;

      function makeTurnEl(t) {
        const el = document.createElement(MODE === 'repeated_no_ids' ? 'div' : 'article');
        el.className = 'turn';
        if (MODE === 'repeated_no_ids') {
          if (t.index === 0) {
            el.setAttribute('data-turn-index', '0');
          }
          el.setAttribute('data-message-author-role', t.role);
        } else {
          el.setAttribute('data-testid', 'conversation-turn-' + t.index);
          el.setAttribute('data-turn-id', 'dom-turn-' + t.index);
          el.setAttribute('data-message-author-role', t.role);
        }
        const md = document.createElement('div');
        md.className = 'markdown';
        const p = document.createElement('p');
        p.textContent = t.text;
        md.appendChild(p);
        el.appendChild(md);
        return el;
      }

      function renderWindow() {
        scroller.innerHTML = '';
        const slice = allTurns.slice(startIdx, endIdx);
        // For column-reverse, DOM children are ordered newest-first visually bottom-to-top
        const ordered = IS_REVERSE ? slice.slice().reverse() : slice;
        for (const t of ordered) {
          scroller.appendChild(makeTurnEl(t));
        }
      }

      renderWindow();

      // Start scrolled to the bottom (latest messages)
      requestAnimationFrame(() => {
        if (IS_REVERSE) {
          scroller.scrollTop = 0;
        } else {
          scroller.scrollTop = scroller.scrollHeight;
        }
      });

      function maybeLoadOlder() {
        if (startIdx <= 0 || loadingPending) return;
        const atTop = IS_REVERSE
          ? scroller.scrollTop <= -(scroller.scrollHeight - scroller.clientHeight - 40)
          : scroller.scrollTop <= 40;
        if (!atTop) return;

        loadingPending = true;
        const doUpdate = () => {
          startIdx = Math.max(0, startIdx - STEP);
          if (MODE === 'virtualized') {
            endIdx = Math.min(TOTAL, startIdx + WINDOW);
          }
          renderWindow();
          if (startIdx > 0) {
            // Keep room to scroll up again
            if (IS_REVERSE) {
              scroller.scrollTop = -Math.max(120, Math.floor((scroller.scrollHeight - scroller.clientHeight) * 0.4));
            } else {
              scroller.scrollTop = 180;
            }
          } else {
            if (IS_REVERSE) {
              scroller.scrollTop = -(scroller.scrollHeight - scroller.clientHeight);
            } else {
              scroller.scrollTop = 0;
            }
          }
          loadingPending = false;
          window.__PHERO_SCROLL_RENDER_COUNT__ = (window.__PHERO_SCROLL_RENDER_COUNT__ || 0) + 1;
        };

        if (DELAY_MS > 0) {
          setTimeout(doUpdate, DELAY_MS);
        } else {
          setTimeout(doUpdate, 40);
        }
      }

      scroller.addEventListener('scroll', maybeLoadOlder);
    })();
  </script>
</body>
</html>`;
}

export function buildDestinationMockPageHtml({
  provider = 'claude',
  attachMode = 'input' // 'input' | 'paste' | 'drop' | 'none'
} = {}) {
  const isGemini = provider === 'gemini';
  const isChatGPT = provider === 'chatgpt';
  const composerHtml = isGemini
    ? `<div class="ql-editor" contenteditable="true" aria-label="Enter a prompt for Gemini"></div>`
    : isChatGPT
      ? `<div id="prompt-textarea" class="ProseMirror" contenteditable="true"></div>`
      : `<div class="ProseMirror"${attachMode === 'drop' ? '' : ' contenteditable="true"'}></div>`;

  const inputHtml =
    attachMode === 'input'
      ? `<input type="file" data-testid="${isGemini ? 'hidden-file-input' : 'file-upload'}" multiple style="display:none" />`
      : '';

  const targetContainerClass = isGemini ? 'input-area-container' : 'composer-container';
  const pageTitle = isGemini ? 'Gemini' : isChatGPT ? 'ChatGPT' : 'Claude';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${pageTitle}</title>
</head>
<body>
  <main>
    <div class="${targetContainerClass}" data-testid="drop-zone" style="padding: 20px; border: 1px solid #444;">
      ${inputHtml}
      <div id="attachment-chips" data-testid="file-attachment-list"></div>
      ${composerHtml}
      <button type="button" data-testid="send-button" id="mock-send-btn">Send</button>
    </div>
  </main>
  <script>
    (function() {
      const MODE = ${JSON.stringify(attachMode)};
      const chips = document.getElementById('attachment-chips');
      window.__PHERO_DEST_STATE__ = {
        attachedFiles: [],
        sendClicked: false,
        methodUsed: null
      };

      document.getElementById('mock-send-btn').addEventListener('click', () => {
        window.__PHERO_DEST_STATE__.sendClicked = true;
      });

      function addFiles(files, method) {
        if (!files || !files.length) return;
        window.__PHERO_DEST_STATE__.methodUsed = method;
        for (const f of files) {
          window.__PHERO_DEST_STATE__.attachedFiles.push({
            name: f.name,
            size: f.size,
            type: f.type
          });
          const chip = document.createElement('div');
          chip.setAttribute('data-testid', ${JSON.stringify(isChatGPT ? 'file-thumbnail' : 'file-attachment-chip')});
          chip.className = 'file-thumbnail';
          chip.textContent = f.name;
          chips.appendChild(chip);
        }
      }

      const fileInput = document.querySelector('input[type="file"]');
      if (fileInput) {
        fileInput.addEventListener('change', e => {
          addFiles(e.target.files, 'input');
        });
      }

      const composer = document.querySelector('.ProseMirror, .ql-editor, [contenteditable="true"]');
      if (composer && MODE === 'paste') {
        composer.addEventListener('paste', e => {
          const files = e.clipboardData?.files;
          if (files && files.length > 0) {
            e.preventDefault();
            addFiles(files, 'paste');
          }
        });
      }

      const dropZone = document.querySelector('[data-testid="drop-zone"]') || composer;
      if (dropZone && MODE === 'drop') {
        dropZone.addEventListener('drop', e => {
          const files = e.dataTransfer?.files;
          if (files && files.length > 0) {
            e.preventDefault();
            addFiles(files, 'drop');
            const pm = document.querySelector('.ProseMirror');
            if (pm) pm.setAttribute('contenteditable', 'true');
          }
        });
      }
    })();
  </script>
</body>
</html>`;
}
