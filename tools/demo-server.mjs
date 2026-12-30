import http from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const PORT = Number(process.env.PHERO_DEMO_PORT || 4173);

function buildSampleMessages(count = 300) {
  return Array.from({ length: count }, (_, i) => ({
    id: `demo-msg-${i}`,
    parent: i === 0 ? null : `demo-msg-${i - 1}`,
    create_time: 1730000000 + i * 15,
    author: { role: i % 2 === 0 ? 'user' : 'assistant' },
    content: {
      content_type: 'text',
      parts: [
        i % 2 === 0
          ? `Demo User Turn #${i + 1}: Explain step ${i + 1} of the handoff architecture.`
          : `Demo Assistant Turn #${i + 1}: Step ${i + 1} streams Markdown in 1.5 MB parts and verifies SHA-256 ID hashes.`
      ]
    }
  }));
}

const sampleMessages = buildSampleMessages(300);

function htmlLayout(title, body) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font-family:system-ui,sans-serif;background:#09090b;color:#f4f4f5;max-width:780px;margin:0 auto;padding:24px}nav a{color:#60a5fa;margin-right:16px}.card{background:#141416;border:1px solid #27272a;border-radius:10px;padding:16px;margin-top:16px}</style></head><body><nav><a href="/">Demo Hub</a><a href="/chatgpt">ChatGPT Mock (300 msgs)</a><a href="/claude">Claude Mock</a><a href="/gemini">Gemini Mock</a></nav>${body}</body></html>`;
}

export function createDemoServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url || '/', `http://localhost:${PORT}`);
    if (url.pathname === '/api/auth/session') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ accessToken: 'demo-local-token' }));
      return;
    }
    if (url.pathname.startsWith('/backend-api/conversations/demo-300')) {
      const before = url.searchParams.get('before');
      const endIdx = before ? Number(before.slice(4)) : sampleMessages.length;
      const startIdx = Math.max(0, endIdx - 50);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        conversation_id: 'demo-300',
        title: 'PHERO 300-Message Demo Thread',
        current_node: sampleMessages[sampleMessages.length - 1].id,
        messages: sampleMessages.slice(startIdx, endIdx),
        page_info: { has_previous_page: startIdx > 0, start_cursor: startIdx > 0 ? `cur-${startIdx}` : null }
      }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (url.pathname === '/chatgpt') {
      res.end(htmlLayout('ChatGPT Demo', '<h1>ChatGPT Demo (300 messages)</h1><div class="card"><article data-testid="conversation-turn-1" data-turn-id="demo-msg-299"><div data-message-author-role="assistant"><div class="markdown"><p>Latest demo assistant turn #300.</p></div></div></article></div>'));
      return;
    }
    if (url.pathname === '/claude') {
      res.end(htmlLayout('Claude Demo', '<h1>Claude Destination Mock</h1><div class="card"><input type="file" multiple /><div class="ProseMirror" contenteditable="true" style="min-height:80px;border:1px solid #3f3f46;padding:8px;border-radius:6px"></div></div>'));
      return;
    }
    if (url.pathname === '/gemini') {
      res.end(htmlLayout('Gemini Demo', '<h1>Gemini Destination Mock</h1><div class="card"><input type="file" multiple /><div class="ql-editor" contenteditable="true" style="min-height:80px;border:1px solid #3f3f46;padding:8px;border-radius:6px"></div></div>'));
      return;
    }
    res.end(htmlLayout('PHERO Local Demo', '<h1>PHERO Local Demo Mode</h1><p>Open any mock provider above to inspect the 300-message sample chat and test destination handoff locally with zero accounts.</p>'));
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const server = createDemoServer();
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`PHERO demo server listening on http://127.0.0.1:${PORT}`);
  });
}
