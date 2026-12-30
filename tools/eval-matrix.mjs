import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchChatGPTConversationViaApi } from '../src/adapters/chatgpt/api-client.js';

function makeMessages(total) {
  return Array.from({ length: total }, (_, i) => ({
    id: `eval-${total}-${i}`,
    parent: i === 0 ? null : `eval-${total}-${i - 1}`,
    create_time: 1730000000 + i * 5,
    author: { role: i % 2 === 0 ? 'user' : 'assistant' },
    content: { content_type: 'text', parts: [`Eval message ${i}`] }
  }));
}

function makeMockFetch(all, { pageSize = 100, flaky = false } = {}) {
  let failedOnce = false;
  const json = (body, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body
  });
  return async url => {
    const u = new URL(url);
    if (u.pathname === '/api/auth/session') return json({ accessToken: 'tok-eval' });
    if (u.pathname.includes('/backend-api/conversation/')) return json({}, 404);
    const before = u.searchParams.get('before');
    if (flaky && before && !failedOnce) {
      failedOnce = true;
      return json({}, 429);
    }
    const endIdx = before ? Number(before.slice(4)) : all.length;
    const startIdx = Math.max(0, endIdx - pageSize);
    return json({
      conversation_id: 'eval-conv',
      title: `Eval ${all.length}`,
      current_node: all[all.length - 1].id,
      messages: all.slice(startIdx, endIdx),
      page_info: { has_previous_page: startIdx > 0, start_cursor: startIdx > 0 ? `cur-${startIdx}` : null }
    });
  };
}

export async function runEvalMatrix({ quick = false } = {}) {
  const sizes = quick ? [50, 200, 1000] : [50, 200, 1000, 3000];
  const scenarios = [];
  for (const size of sizes) {
    scenarios.push({ label: `${size} msgs (normal)`, size, flaky: false });
  }
  scenarios.push({ label: '200 msgs (flaky 429)', size: 200, flaky: true });

  const rows = [];
  for (const s of scenarios) {
    const all = makeMessages(s.size);
    const t0 = performance.now();
    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/eval-conv', {
      fetchImpl: makeMockFetch(all, { flaky: s.flaky }),
      sleepFn: async () => {},
      skipLegacyFallback: true
    });
    const elapsedMs = Math.round(performance.now() - t0);
    const pct = ((res.messages.length / s.size) * 100).toFixed(1);
    rows.push({
      scenario: s.label,
      expected: s.size,
      captured: res.messages.length,
      completenessPct: `${pct}%`,
      status: res.completeness,
      method: res.method,
      elapsedMs
    });
  }
  return rows;
}

function formatMarkdownTable(rows) {
  const header = '| Scenario | Expected | Captured | Completeness | Status | Method | Elapsed (ms) |\n| --- | ---: | ---: | ---: | --- | --- | ---: |';
  const body = rows.map(r => `| ${r.scenario} | ${r.expected} | ${r.captured} | ${r.completenessPct} | ${r.status} | ${r.method} | ${r.elapsedMs} |`).join('\n');
  return `${header}\n${body}`;
}

async function main() {
  const quick = process.argv.includes('--quick');
  const rows = await runEvalMatrix({ quick });
  const table = formatMarkdownTable(rows);
  console.log(table);

  if (process.argv.includes('--write')) {
    const evalPath = path.resolve(process.cwd(), 'docs', 'EVALUATION.md');
    const existing = fs.existsSync(evalPath) ? fs.readFileSync(evalPath, 'utf8') : '# Evaluation\n';
    const section = `\n\n## Latest Automated Eval Matrix (${new Date().toISOString().slice(0, 10)})\n\n${table}\n`;
    fs.writeFileSync(evalPath, existing.replace(/\n\n## Latest Automated Eval Matrix[\s\S]*$/m, '') + section);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
