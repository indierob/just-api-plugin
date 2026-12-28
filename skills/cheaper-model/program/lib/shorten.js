// What fills a request to Claude, and how large it is after the API has cleared old tool results.
// Rules: https://platform.claude.com/docs/en/build-with-claude/context-editing and .../context-windows, read on 28 December 2026.
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x), blocks = c => (typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c.filter(isObj) : isObj(c) ? [c] : []);
const size = x => (x === undefined ? 0 : typeof x === 'string' ? x.length : JSON.stringify(x, (k, v) => (k === 'signature' ? undefined : v)).length);
// A rough count without a tokenizer. Good enough to see an order of size, not to stay just below a limit.
export const estimate = b => Math.ceil(size(b) / 4);
export const EDIT = 'clear_tool_uses_20250919', BETA = 'context-management-2025-06-27';
// The API clears old tool results before it looks at the size, when the request asks for it. Seen on the real API on 28 December 2026: about 220,000 tokens went through a window of 200,000.
export function sizeAfterEdits(b, beta = '') {
  const all = estimate(b), edit = (Array.isArray(b.context_management?.edits) ? b.context_management.edits : []).find(e => e?.type === EDIT);
  if (!edit || !`${beta}`.includes(BETA)) return all;
  const results = (b.messages || []).flatMap(m => blocks(m?.content)).filter(x => x.type === 'tool_result'), over = edit.trigger?.type === 'tool_uses' ? results.length > edit.trigger.value : all > (edit.trigger?.value ?? 100_000);
  return over ? all - results.slice(0, Math.max(0, results.length - (edit.keep?.value ?? 3))).reduce((n, x) => n + Math.max(0, estimate(x.content ?? '') - 10), 0) : all;
}
// Pictures count by their size in pixels, not by the length of their base64 text, so they get their own line without a share.
const media = x => blocks(x).filter(b => (b.type === 'image' || b.type === 'document') && b.source?.type === 'base64');
const without = x => (Array.isArray(x) ? x.filter(b => !media([b]).length) : x);
export function whatFills(b, keep = 3) {
  const rows = new Map(), names = new Map(), add = (name, n, kind) => { const r = rows.get(name) || { name, kind, count: 0, characters: 0, largest: 0 }; r.count++; r.characters += n; r.largest = Math.max(r.largest, n); rows.set(name, r); };
  let pictures = 0; const results = [];
  if (b.system) add('The system prompt', size(b.system), 'system');
  for (const t of b.tools || []) add('Tool definitions', size(t), 'tools');
  for (const m of b.messages || []) for (const x of blocks(m?.content)) {
    if (x.type === 'tool_use') { names.set(x.id, x.name); add('Tool calls that Claude wrote', size(x.input), 'calls'); }
    else if (x.type === 'tool_result') { const inner = without(x.content), n = size(inner); pictures += media(x.content).length; results.push(n); add(`Results of ${names.get(x.tool_use_id) || 'a tool'}`, n, 'results'); }
    else if (/thinking$/.test(x.type)) add('Thinking', size(x.thinking || ''), 'thinking');
    else if (media([x]).length) pictures++;
    else add(m.role === 'user' ? 'Texts with the role user' : m.role === 'assistant' ? 'Texts that Claude wrote' : 'Later system messages', size(x.text ?? x), 'texts');
  }
  const list = [...rows.values()].filter(r => r.characters).sort((x, y) => y.characters - x.characters), total = list.reduce((n, r) => n + r.characters, 0), old = results.slice(0, Math.max(0, results.length - keep)).reduce((n, x) => n + x, 0);
  for (const r of list) r.share = total ? r.characters / total : 0;
  return { rows: list, total, results: results.length, cleared: old, left: total - old, pictures, messages: (b.messages || []).length };
}
