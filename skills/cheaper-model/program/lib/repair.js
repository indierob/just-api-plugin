// A whole request to the Messages API: what the API refuses, and one corrected version of it. The work is done by the checkers of the single pages. Used by /claude-api-error-400
// and by `just-api explain`.
import { explain } from './errors.js';
import { fixTools } from './fix.js';
import { repairHistory } from './history.js';
import { convertRequest, ENDS, nameOf, newestOf, samplingFaults, TARGETS } from './move.js';
import { isObject, list, own, refusals } from './refuse.js';
import { structured } from './structured.js';

const wordsOf = c => list(c).map(b => b.text || '').join('\n');
// The request in what was pasted: the request itself, { body }, { params } of a batch, { request }, or a text of it
export function requestIn(x) {
  for (let i = 0; i < 4 && isObject(x); i++) {
    if (Array.isArray(x.messages) || ('model' in x && ('max_tokens' in x || 'tools' in x))) return x;
    const next = x.request ?? x.body ?? x.params ?? x.json_data ?? x.json; if (typeof next === 'string') { try { x = JSON.parse(next); } catch { return null; } } else x = next;
  }
  return null;
}
// { refused, changes, by_hand, left, fixed }. left is what the API would still refuse in the corrected version.
export function repairRequest(input, { version, beta } = {}) {
  const refused = refusals(input, { version, beta }).map(r => ({ ...r, ...(explain(r.message)[0] || {}), message: r.message })), changes = [], by_hand = [];
  let body = structuredClone(input), moved = 0; const place = at => String(at).replace(/^messages\.(\d+)(?:\.content\.(\d+))?.*/, (_, m, p) => `message ${+m + moved + 1} of the conversation${p ? `, part ${+p + 1}` : ''}`), did = (at, what) => changes.push({ at: place(at), what }), hand = (at, what) => by_hand.push({ at: place(at), what }); // As the places in explain()
  const first = Array.isArray(body.messages) ? body.messages.findIndex(m => m?.role !== 'system' && m?.role !== 'developer') : 0;
  if (first > 0) { // As the OpenAI API has it
    const text = body.messages.slice(0, first).map(m => wordsOf(m.content)).join('\n\n'); refused.unshift({ status: 400, ...explain('Unexpected role "system"')[0] });
    body.system = body.system ? [...list(body.system), { type: 'text', text }] : text; body.messages = body.messages.slice(first); did('messages.0', 'the system message is now the field "system"'); moved = first;
  }
  const theirs = (body.messages || []).some(m => m?.role === 'tool' || m?.role === 'function' || Array.isArray(m?.tool_calls)), wrapped = Array.isArray(body.tools) && body.tools.some(t => t?.type === 'function');
  if (theirs) { refused.splice(0, refused.length, ...refused.filter(r => r.group !== 'Conversation' || r.id === 'system-role'), { status: 400, ...explain('Unexpected role "tool"')[0] }); did('the messages', 'tool calls and results are now in the format of Claude'); }
  if (wrapped) refused.push({ status: 400, ...explain("Input tag 'function'")[0] });
  if (Array.isArray(body.messages) && body.messages.length) { const r = repairHistory(body); if (r.changes.length || r.converted) body = r.fixed; for (const c of r.changes) did(c.at, c.what); for (const c of r.by_hand) if (!/ends with an answer/.test(c.what)) hand(c.at, c.what); }
  if (Array.isArray(body.tools) && body.tools.length && body.tools.every(isObject)) {
    const seen = new Set(), before = body.tools.length; body.tools = body.tools.filter(t => { const s = JSON.stringify(t); return seen.has(s) ? false : seen.add(s); });
    if (body.tools.length < before) did('the tools', `${before - body.tools.length} removed that stood there twice`);
    const r = fixTools({ tools: body.tools }); body.tools = r.fixed.tools; const all = body.tools.map(t => t.name), twice = [...new Set(all.filter((n, i) => n && all.indexOf(n) < i))];
    if (twice.length) hand('the tools', `Different tools are named ${twice.slice(0, 5).map(n => `\`${n}\``).join(', ')}. Give each its own name, for example with the name of its server in front.`);
    const names = new Map(r.changes.filter(c => c.new_name).map(c => [c.tool, c.new_name])), rename = x => { if (names.has(x?.name)) x.name = names.get(x.name); };
    if (isObject(body.tool_choice)) rename(body.tool_choice); for (const m of body.messages || []) for (const b of Array.isArray(m?.content) ? m.content : []) if (b?.type === 'tool_use') rename(b);
    for (const c of r.changes) { did(`the tool ${c.tool}`, c.did.join('. ')); for (const w of c.check_by_hand || []) hand(`the tool ${c.tool}`, w); }
    if (names.size) hand('your code', `Claude now calls ${[...names].map(([a, b]) => `${b} instead of ${a}`).slice(0, 5).join(', ')}. Change the name back before you run the tool.`);
  }
  if (body.output_config?.format || body.output_format || (body.tools || []).some(t => isObject(t) && t.strict && own(t))) {
    const r = structured(body, { model: body.model }), format = body.output_config?.format || body.output_format;
    if (r.parts.some(p => p.changes.length)) { const was = body; body = r.fixed; if (!format && was.output_config) body.output_config = was.output_config; }
    for (const p of r.parts) { for (const c of p.changes) did(`${p.name}, ${c.at}`, c.what); for (const c of p.unpack) hand(`${p.name}, ${c.at}`, c.how === 'pairs' ? 'The answer holds a list of { key, value } here. Turn it back into a dictionary.' : 'The answer holds a text with JSON here. Parse it.'); for (const c of p.by_hand) hand(`${p.name}, ${c.at}`, c.what); }
    for (const m of r.limits_after) hand('the schemas', `${m}. Make fields required, or split the request.`);
    for (const m of r.ways.room.refused) hand('the schemas', `${m} What takes the room, and the schema in parts that fit: just-api.ai/claude-compiled-grammar-too-large`);
  }
  const name = nameOf(body.model), id = `claude-${name}`, gone = ENDS[name] && Date.parse(ENDS[name]) < Date.now();
  if (TARGETS[id] || gone) { const r = convertRequest(body, TARGETS[id] ? id : newestOf(body.model)); body = r.body; for (const c of r.changes) did('the settings', c); for (const c of r.todo) hand('the settings', c); }
  else if (samplingFaults(body, version).length) { const both = body.temperature != null && body.top_p != null && !/deprecated|Extra/.test(samplingFaults(body, version)[0]); for (const k of both ? ['top_p'] : ['temperature', 'top_p', 'top_k']) if (k in body) { delete body[k]; did('the settings', `${k} removed`); } if (samplingFaults(body, version).length) { delete body.temperature; did('the settings', 'temperature removed'); } }
  if (!(body.max_tokens > 0)) { body.max_tokens = 16000; did('the settings', 'max_tokens set to 16,000'); }
  if (body.max_tokens < 2000 && body.thinking?.type !== 'disabled' && /(opus|sonnet|haiku|fable|mythos)-5/.test(String(body.model)) && !by_hand.some(h => /max_tokens/.test(h.what))) hand('the settings', `\`max_tokens\` is ${body.max_tokens.toLocaleString('en')}. This model thinks first, and thinking counts towards the limit, so the answer can be [cut off or empty](https://just-api.ai/claude-empty-response). Set 16000. You pay only for what it writes.`);
  const last = body.messages?.at(-1); if (last?.role === 'assistant' && refused.some(r => r.id === 'prefill') && !by_hand.some(h => /last message is from the assistant/.test(h.what))) hand('the last message', 'It is from the assistant. End with a user message.');
  return { refused, changes, by_hand, left: refusals(body, { version, beta }).map(r => r.message), fixed: body };
}
