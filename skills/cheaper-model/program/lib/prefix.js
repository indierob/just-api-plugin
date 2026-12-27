// Compares two requests of the same conversation: what the prompt cache can still read, and which thinking blocks fail Anthropic's prefix check.
// Runs in browsers and in Node. The rules are from Anthropic's documentation, read on 27 December 2026:
// https://platform.claude.com/docs/en/build-with-claude/prompt-caching, …/cache-diagnostics, …/preserved-thinking/prefix-checks and the pages next to it
import { nameOf } from './move.js';
import { PRICES, title } from './cost.js';

const DOCS = 'https://platform.claude.com/docs/en/build-with-claude/';
const WINDOW = 20; // A breakpoint looks for an earlier cache entry at 20 positions, its own included.
const LEVEL = { none: 0, tools: 1, system: 2, messages: 3 };
// The shortest prompt each model caches, in tokens.
const SHORTEST = { 'opus-4-8': 1024, 'opus-4-1': 1024, 'sonnet-5': 1024, 'sonnet-4-6': 1024, 'opus-4-7': 2048, 'opus-4-6': 4096, 'opus-4-5': 4096, 'haiku-4-5': 4096 };
const shortest = m => SHORTEST[m] ?? (/^(fable-5|mythos-5|opus-5|sonnet-5-|haiku-5)/.test(m) ? 512 : null);
// What a model does with a thinking block that fails the check, unless the request chooses.
const CHECK = { 'fable-5-2': 'error', 'mythos-5-2': 'error', 'mythos-5-1': 'error', 'opus-5-6': 'error', 'sonnet-5-6': 'error', 'fable-5-1': 'possible', 'opus-5-5': 'possible', 'sonnet-5-5': 'possible', 'haiku-5-5': 'possible' };
// Whose thinking blocks a model reads, for the models that run the check.
const READS = { 'fable-5-2': 'fable-5-2 mythos-5-2 fable-5-1 mythos-5-1 opus-5-5 sonnet-5-5 haiku-5-5', 'fable-5-1': 'fable-5-1 mythos-5-1 opus-5-5', 'opus-5-6': 'fable-5-2 mythos-5-2 opus-5-6 opus-5-5 sonnet-5-6 sonnet-5-5 haiku-5-5', 'opus-5-5': 'opus-5-5 sonnet-5-5 haiku-5-5', 'sonnet-5-6': 'opus-5-5 sonnet-5-6 sonnet-5-5 haiku-5-5', 'sonnet-5-5': 'sonnet-5-5 haiku-5-5', 'haiku-5-5': 'haiku-5-5' };
READS['mythos-5-2'] = READS['fable-5-2']; READS['mythos-5-1'] = READS['fable-5-1'];
const MEDIUM = /^(opus-5-[56]|sonnet-5-6|haiku-5-5)$/, QUIET = /^(opus-4|sonnet-4|haiku-4|\w+-3)/, FORGETS = /^(haiku-4-5|sonnet-4-5|sonnet-4|opus-4-1|opus-4)$/;
const APPENDS = /^(fable-5|mythos-5|opus-5|opus-4-8|haiku-5-5|sonnet-5-)/; // These take { "role": "system" } inside messages.

const isObject = x => x && typeof x === 'object' && !Array.isArray(x);
const s = n => (n === 1 ? '' : 's');
const num = x => x.toLocaleString('en');
// JSON with sorted keys. With `order` on, arguments and schemas keep their key order, because the model reads them in that order.
const flat = (v, order, free) => (Array.isArray(v) ? `[${v.map(x => flat(x, order, free)).join()}]` : isObject(v)
  ? `{${(free && order ? Object.keys(v) : Object.keys(v).sort()).filter(k => free || (v[k] !== null && k !== 'cache_control')).map(k => `${JSON.stringify(k)}:${flat(v[k], order, free || k === 'input' || k === 'input_schema')}`).join()}}` : JSON.stringify(v ?? null));
const isThinking = b => b.type === 'thinking' || b.type === 'redacted_thinking';
const marked = v => !!v.cache_control || (Array.isArray(v.content) && v.content.some(c => c?.cache_control));
const list = c => (typeof c === 'string' ? (c ? [{ type: 'text', text: c }] : []) : Array.isArray(c) ? c.map(b => (typeof b === 'string' ? { type: 'text', text: b } : b)) : []).filter(isObject);

function weigh(v) { // About how many characters the model reads. Pictures and files count as 5,000.
  if (typeof v === 'string') return v.length;
  if (Array.isArray(v)) return v.reduce((n, x) => n + weigh(x), 0);
  if (!isObject(v)) return 4;
  if ((v.type === 'image' || v.type === 'document') && v.source?.type !== 'text' && v.source) return 5000;
  return Object.entries(v).reduce((n, [k, x]) => n + (k === 'signature' || k === 'cache_control' ? 0 : k.length + 4 + weigh(x)), 0);
}
function item(section, path, v, extra) {
  return { section, path, v, type: v.type || 'tool', ...extra, thinking: section === 'messages' && isThinking(v), same: flat(v, true), equal: flat(v, false), marked: marked(v), size: section === 'tools' ? weigh(v) : v.type === 'text' ? (v.text || '').length + 8 : weigh(v) };
}
function refersTo(x, names = new Set()) {
  if (Array.isArray(x)) x.forEach(y => refersTo(y, names));
  else if (isObject(x)) { if (x.type === 'tool_reference') names.add(x.name || x.tool_name); Object.values(x).forEach(y => refersTo(y, names)); }
  return names;
}
function blocks(req, named) {
  const seen = t => !t.defer_loading || named.has(t.name); // A deferred tool is not part of the prompt until something refers to it.
  return [
    ...(Array.isArray(req.tools) ? req.tools : []).filter(isObject).map((t, i) => [t, i]).filter(([t]) => seen(t)).map(([t, i]) => item('tools', `tools.${i}`, t, { name: t.name || t.mcp_server_name || t.type })),
    ...list(req.system).map((b, i) => item('system', `system.${i}`, b)),
    ...(req.messages || []).flatMap((m, i) => list(m?.content).map((b, j) => item('messages', `messages.${i}.content.${j}`, b, { role: m.role, message: i }))),
  ];
}

// Everything a thinking block in message i is bound to, as one text: the tools, the system prompt and the earlier messages, without other thinking blocks.
export function textBefore(req, i) {
  const messages = (req.messages || []).slice(0, i);
  return blocks({ ...req, messages }, refersTo(messages)).filter(x => !x.thinking).map(x => `${x.section}${x.role || ''}${x.equal}`).join('\n');
}

// ---- Reading what somebody pasted
const isRequest = x => isObject(x) && Array.isArray(x.messages);
const isResponse = x => isObject(x) && x.role === 'assistant' && Array.isArray(x.content) && (x.type === 'message' || x.usage || x.stop_reason);
export function readLog(text) { // Requests and answers, also in a list or a log. Wrappers such as { request, response } or { params } are opened.
  const roots = [], out = []; let bad = 0, start = -1, depth = 0, quoted = false;
  for (let i = 0; i < text.length; i++) { // JSON values one after the other, with or without anything in between.
    const c = text[i];
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; } else if (c === '"') quoted = depth > 0;
    else if (c === '{' || c === '[') { if (!depth++) start = i; } else if ((c === '}' || c === ']') && depth && !--depth) try { roots.push(JSON.parse(text.slice(start, i + 1))); } catch { bad++; }
  }
  if (depth) bad++;
  const open = (x, depth) => {
    if (typeof x === 'string' && /^\s*\{/.test(x)) try { x = JSON.parse(x); } catch { return; }
    if (isRequest(x)) out.push({ request: x }); else if (isResponse(x)) out.push({ response: x });
    else if (Array.isArray(x)) x.forEach(y => open(y, depth + 1));
    else if (isObject(x) && depth < 6) for (const k of [...new Set(['params', 'body', 'request', 'request_body', ...Object.keys(x)])]) if (x[k] && typeof x[k] !== 'number') open(x[k], depth + 1);
  };
  roots.forEach(x => open(x, 0));
  return { items: out, bad };
}

// ---- What changed
const WHEN = /\d{4}-\d\d-\d\d|\d{1,2}:\d\d|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(mon|tues|wednes|thurs|fri|satur|sun)day\b|\b1[6-9]\d{8}(\d{3})?\b/i, CLOCK = /\d{1,2}:\d\d|\b1[6-9]\d{8}/, IDS = /[0-9a-f]{8}-?[0-9a-f]{4}|\b(req|msg|sess|session|run|trace|id)[_-][\w-]{6,}/i;
export function snippet(a, b) { // The first place where two texts differ, with a few words around it.
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let x = a.length, y = b.length; while (x > i && y > i && a[x - 1] === b[y - 1]) { x--; y--; }
  while (i > 0 && /[\w:.+-]/.test(a[i - 1] || '')) i--; while (/[\w:.+-]/.test(a[x] || '') && a[x] === b[y]) { x++; y++; }
  const from = Math.max(0, i - 40), cut = (t, end) => `${from ? '…' : ''}${t.slice(from, Math.min(end + 25, i + 160))}${Math.min(end + 25, i + 160) < t.length ? '…' : ''}`;
  const was = a.slice(i, x), now = b.slice(i, y), short = was.length < 60 && now.length < 60;
  return { before: cut(a, x), after: cut(b, y), what: !short ? null : CLOCK.test(was) && CLOCK.test(now) ? 'time' : WHEN.test(was) && WHEN.test(now) ? 'date' : IDS.test(was) && IDS.test(now) ? 'id' : /^[\d.,\s]+$/.test(was) && /^[\d.,\s]+$/.test(now) ? 'number' : null };
}
const plain = v => (v.type === 'text' ? v.text || '' : typeof v.content === 'string' ? v.content : Array.isArray(v.content) ? v.content.map(c => (c?.type === 'text' ? c.text : `[${c?.type}]`)).join('\n') : flat(v, true, true));
const NAMES = { text: 'text', tool_use: 'tool call', tool_result: 'tool result', image: 'image', document: 'document', thinking: 'thinking block', redacted_thinking: 'thinking block' };
const kind = x => NAMES[x.type] || `\`${x.type}\` block`;
const WHAT = { time: 'The time', date: 'The date', id: 'An ID', number: 'A number' };

function toolChanges(a, b, appends) {
  const out = [], was = new Map(a.map(t => [t.name, t])), now = new Map(b.map(t => [t.name, t])), names = x => x.map(t => `\`${t.name}\``).slice(0, 8).join(', ') + (x.length > 8 ? ` and ${x.length - 8} more` : '');
  const gone = a.filter(t => !now.has(t.name)), extra = b.filter(t => !was.has(t.name)), kept = a.filter(t => now.has(t.name)), keptNow = b.filter(t => was.has(t.name));
  const path = b.find((t, i) => t.same !== a[i]?.same)?.path || a[b.length]?.path || 'tools', late = appends ? `Keep \`tools\` as it was and send the change in a \`"role": "system"\` message, with a [\`tool_addition\` or \`tool_removal\` block](${DOCS}preserved-thinking/change-tools-or-instructions#tool-changes).` : 'Send every tool from the first request on.';
  if (extra.length) out.push({ path, what: `${extra.length} tool${s(extra.length)} added: ${names(extra)}`, fix: late });
  if (gone.length) out.push({ path, what: `${gone.length} tool${s(gone.length)} removed: ${names(gone)}`, fix: `${late} To switch tools off for one request, set \`tool_choice\` to \`none\`.` });
  for (const t of kept) {
    const n = now.get(t.name); if (n.same === t.same) continue;
    if (n.equal === t.equal) { out.push({ path: n.path, what: `The schema of \`${t.name}\` has its keys in another order`, fix: 'Write the schemas with a fixed key order, for example sorted. Some languages shuffle the keys of a map.', orderOnly: true }); continue; }
    out.push({ path: n.path, ...snippet(flat(t.v, true), flat(n.v, true)), what: `The tool \`${t.name}\` changed`, fix: 'Build the tool list once for each conversation and send that copy every time.' });
  }
  if (kept.map(t => t.name).join('\0') !== keptNow.map(t => t.name).join('\0')) out.push({ path, what: 'The same tools come in another order', fix: 'Send the tools in a fixed order, for example sorted by name.' });
  return out;
}
function systemChanges(a, b, appends) {
  const out = [], add = appends ? `append a \`"role": "system"\` message with the new instruction` : 'put the new instruction into the newest user message';
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] && b[i]) {
      if (a[i].same === b[i].same) continue;
      const d = snippet(plain(a[i].v), plain(b[i].v));
      out.push({ path: b[i].path, ...d, what: `${WHAT[d.what] || 'The text'} ${d.what ? 'in' : 'of'} the system prompt changed`, fix: d.what ? `Leave the system prompt as it was at the start of the conversation. Put the new value into its own text block of the newest user message, and only when it matters.${d.what === 'date' ? ' A date without a time changes at midnight, so only conversations that run past it are hit.' : ''}` : `Leave the system prompt as it was, and ${add}.` });
    } else out.push({ path: (b[i] || a[i]).path, what: `A block of the system prompt was ${b[i] ? 'added' : 'removed'}`, before: a[i] && plain(a[i].v).slice(0, 120), after: b[i] && plain(b[i].v).slice(0, 120), fix: `Leave the system prompt as it was, and ${add}.` });
  }
  return out;
}
function messageChanges(a, b, reply) { // a: the blocks of the first request and, if known, of its answer. b: the blocks of the second.
  const out = [], eq = (x, y) => x && y && x.role === y.role && x.same === y.same; let i = 0, j = 0;
  const run = (list, from, k) => list.slice(from, from + k), store = 'Send what you sent before, block for block. If your code adds text to a message, store it with that message.';
  while (i < a.length && out.length < 20) {
    const x = a[i], y = b[j];
    if (eq(x, y)) { i++; j++; continue; }
    const missing = () => { const rest = (reply || a.length) - i; out.push({ path: x.path, what: `The last ${rest === 1 ? 'block' : `${rest} blocks`} of the first request ${rest === 1 ? 'is' : 'are'} missing`, before: x.thinking ? undefined : plain(x.v).slice(0, 120), fix: store, at: [i, j] }); };
    if (!y) { if (!reply || i < reply) missing(); break; }
    const inPlace = x.role === y.role && x.type === y.type && !x.thinking;
    if (reply && i >= reply && x.role !== y.role) { out.push({ path: y.path, at: [i, j], what: 'The answer of Claude is missing or incomplete', before: x.thinking ? undefined : plain(x.v).slice(0, 120), fix: 'Send every answer of Claude back whole, right after the message it answers.' }); break; }
    let gone = 0, extra = 0;
    if (!(inPlace && (i + 1 >= a.length || eq(a[i + 1], b[j + 1])))) {
      for (let k = 1; i + k < a.length && !gone; k++) if (eq(a[i + k], y) && (i + k + 1 >= a.length || !b[j + 1] || eq(a[i + k + 1], b[j + 1]))) gone = k;
      for (let k = 1; j + k < b.length && !extra; k++) if (eq(b[j + k], x) && (i + 1 >= a.length || eq(a[i + 1], b[j + k + 1]))) extra = k;
    }
    if (gone && (!extra || gone <= extra)) {
      const r = run(a, i, gone), th = r.every(t => t.thinking);
      out.push({ path: x.path, at: [i, j], what: th ? `${gone} thinking block${s(gone)} left out` : `${gone} block${s(gone)} removed${i === 0 ? ' from the start of the conversation' : ''}`, ...(!th && { before: plain(x.v).slice(0, 120) }), thinkingOnly: th,
        fix: th ? 'Send every answer of Claude back whole. Thinking blocks with empty text are complete, because the reasoning is in the `signature`.' : `Cut old turns rarely and in large steps, because every cut starts the cache again. Or let the API do it: [compaction](${DOCS}compaction-on-demand) or [context editing](${DOCS}context-editing).` });
      i += gone; continue;
    }
    if (extra) { out.push({ path: y.path, at: [i, j], what: `${extra} block${s(extra)} added before older ones`, after: plain(y.v).slice(0, 120), fix: 'Put new content at the end, after everything you sent before.' }); j += extra; continue; }
    if (inPlace) {
      if (x.equal === y.equal) out.push({ path: y.path, at: [i, j], what: `The arguments of the call \`${x.v.name}\` have their keys in another order`, fix: 'Keep the answer of Claude as you received it, or write JSON with a fixed key order.', orderOnly: true });
      else {
        const p = plain(x.v), q = plain(y.v), d = p === q ? snippet(flat(x.v, true), flat(y.v, true)) : snippet(p, q), cut = x.type === 'tool_result' && q.length < p.length * .8;
        out.push({ path: y.path, at: [i, j], ...d, what: cut ? 'An old tool result was shortened or cleared' : d.what ? `${WHAT[d.what]} in an earlier ${x.role} message changed` : `An earlier ${kind(x)}${x.type === 'text' ? ` of the ${x.role === 'assistant' ? 'answer' : `${x.role} message`}` : ''} changed`,
          fix: cut ? `Shorten a result before you send it for the first time. To clear old ones later, use [context editing](${DOCS}context-editing#tool-result-clearing) with \`clear_tool_uses_20250919\`. It keeps the thinking valid, but the cache starts again each time, so set \`clear_at_least\`.` : x.role === 'assistant' ? 'Send the answers of Claude back as you received them.' : store });
      }
      i++; j++; continue;
    }
    if (x.role !== y.role) { missing(); break; }
    out.push({ path: y.path, at: [i, j], what: `A ${kind(x)} became a ${kind(y)}`, before: plain(x.v).slice(0, 120), after: plain(y.v).slice(0, 120), fix: store }); i++; j++;
  }
  return out;
}

// ---- Settings that are part of the prompt, or that switch the cache
function settingChanges(a, b, ma, mb) {
  const out = [], put = (path, level, x, y, fix, sure = true) => out.push({ path, level, sure, before: x, after: y, what: `\`${path}\` changed from ${x} to ${y}`, fix });
  if (ma !== mb || a.model !== b.model) put('model', 'none', a.model || 'nothing', b.model || 'nothing', 'Every model has its own cache. Stay on one model within a conversation.');
  const speed = r => r.speed || 'standard'; if (speed(a) !== speed(b)) put('speed', 'tools', speed(a), speed(b), 'Fast and standard requests do not share what comes after the tools.');
  const format = r => flat(r.output_config?.format ?? r.output_format ?? null, true); if (format(a) !== format(b)) out.push({ path: 'output_config.format', level: 'none', sure: true, what: 'The output format changed', fix: 'Keep one JSON schema for the whole conversation.' });
  const type = (r, m) => r.thinking?.type || (QUIET.test(m || '') ? 'disabled' : 'adaptive'), think = (r, m) => type(r, m) + (r.thinking?.budget_tokens ? `, ${num(r.thinking.budget_tokens)} tokens` : '');
  if (think(a, ma) !== think(b, mb)) put('thinking', 'system', think(a, ma), think(b, mb), 'Keep the thinking settings the same in a conversation. On some models this change also hits the tools and the system prompt.');
  const effort = (r, m) => r.output_config?.effort || (MEDIUM.test(m || '') ? 'medium' : 'high');
  if (effort(a, ma) !== effort(b, mb)) put('output_config.effort', 'system', effort(a, ma), effort(b, mb), `Keep one effort in a conversation${CHECK[mb] || mb === 'opus-5' ? `, or change it [in a message](${DOCS}effort-per-message)` : ''}.`, false);
  const choice = r => flat({ type: 'auto', ...r.tool_choice, disable_parallel_tool_use: !!r.tool_choice?.disable_parallel_tool_use }), say = r => `\`${r.tool_choice?.type || 'auto'}${r.tool_choice?.name ? ` ${r.tool_choice.name}` : ''}\``;
  if (choice(a) !== choice(b)) put('tool_choice', 'system', say(a), say(b) + (say(a) === say(b) ? ' with other options' : ''), 'Another `tool_choice` drops the cached messages. Tools and system prompt stay cached.');
  if (flat(a.context_management ?? null) !== flat(b.context_management ?? null)) out.push({ path: 'context_management', level: 'messages', sure: false, what: '`context_management` changed', fix: 'Clearing old content moves the point up to which the cache is valid.' });
  return out;
}
const pictures = x => x.some(b => b.type === 'image' || (Array.isArray(b.v.content) && b.v.content.some(c => c?.type === 'image')));

// ---- The two checks
function forgets(x, model) { // These models drop the thinking of earlier turns as soon as new text of the user arrives.
  if (!FORGETS.test(model || '')) return x;
  const turn = x.findLastIndex(y => y.role === 'user' && y.type !== 'tool_result'); return x.filter((y, i) => !y.thinking || i > turn);
}
function readCache(A, B, sentA, sentB, settings, model, dropped) {
  const a = forgets(sentA, model), b = forgets(sentB, model);
  const auto = (r, x) => { if (!r.cache_control) return []; let i = x.length - 1; while (i >= 0 && (x[i].thinking || (x[i].type === 'text' && !x[i].v.text))) i--; return i < 0 ? [] : [i]; };
  const entries = (r, x) => [...new Set([...x.flatMap((y, i) => (y.marked ? [i] : [])), ...auto(r, x)])].sort((p, q) => p - q);
  const wrote = entries(A, a), asks = entries(B, b), per = /-4(-[1-6])?$/.test(model || '') ? 4 : 3.2, sum = (x, end) => Math.round(x.slice(0, end + 1).reduce((n, y) => n + y.size, 0) / per);
  let first = 0; while (first < a.length && first < b.length && a[first].same === b[first].same && a[first].role === b[first].role && a[first].section === b[first].section && b[first].path !== dropped) first++;
  const keeps = Math.min(LEVEL.messages, ...settings.filter(x => x.sure).map(x => LEVEL[x.level])), flips = pictures(a) !== pictures(b), limit = flips ? Math.min(keeps, LEVEL.system) : keeps;
  const usable = wrote.filter(p => p < first && LEVEL[a[p].section] <= limit);
  let hit = -1, far = null;
  for (const q of asks) {
    let n = 0, last = null;
    for (let p = q; p >= 0; p--) {
      const run = b[p].type === 'tool_use' || b[p].type === 'tool_result' ? b[p].type : null;
      if (!run || run !== last) n++; last = run;
      if (usable.includes(p)) { if (n <= WINDOW) hit = Math.max(hit, p); else if (!far || p > far.p) far = { p, n }; break; }
    }
  }
  const end = wrote.at(-1) ?? -1, written = end < 0 ? 0 : sum(a, end), read = hit < 0 ? 0 : sum(b, hit), lost = Math.max(0, written - read), min = shortest(model), price = PRICES[model];
  const tooShort = min && end >= 0 && written < min * 1.25 ? (written < min * .75 ? 'yes' : 'maybe') : null;
  const why = !wrote.length ? 'The first request has no `cache_control`, so nothing was written to the cache.' : !asks.length ? 'The second request has no `cache_control`, so it does not read the cache.' : tooShort === 'yes' ? `The first request marks only about ${num(written)} tokens. ${title(model)} caches from ${num(min)} tokens on, and gives no error below that.` : null;
  let last = first - 1; while (last >= 0 && (b[last].thinking || !b[last].size)) last--;
  const result = why ? 'off' : hit === end ? 'hit' : hit >= 0 ? 'part' : 'miss';
  return { result, why, wrote: wrote.map(p => a[p].path), asks: asks.map(p => b[p].path), read_up_to: hit < 0 ? null : b[hit].path, tokens_written: written, tokens_read: result === 'off' ? 0 : read, tokens_lost: result === 'off' ? 0 : lost, too_short: tooShort, minimum: min, pictures: flips,
    // The breakpoint is on something that changes, although a lot before it stays the same.
    misplaced: result === 'miss' && !far && last >= 0 && !settings.some(x => x.sure) && !flips && wrote.every(p => p >= first) ? { path: b[last].path, tokens: sum(b, last) } : null,
    forgot: a.length < sentA.length || b.length < sentB.length ? sentB.length - b.length > sentA.length - a.length : false,
    too_far: hit < 0 && far && result === 'miss' ? { entry: b[far.p].path, blocks: far.n - 1 } : hit >= 0 && hit < end && far && far.p > hit ? { entry: b[far.p].path, blocks: far.n - 1 } : null,
    extra_usd: price && lost && result !== 'off' ? lost * price[0] * (1.25 - price[2]) / 1e6 : 0 };
}
function checkThinking(B, a, b, replyFrom, ma, mb) {
  const old = CHECK[ma], now = CHECK[mb], setting = B.thinking?.block_binding?.prefix_mismatch_behavior, all = b.filter(x => x.thinking);
  const id = x => x.v.signature || x.v.data || x.v.thinking || '';
  if (setting && ['disabled', 'between_tools'].includes(B.thinking?.type)) return { result: 'refused', blocks: [] };
  if (!all.length) return { result: 'none', blocks: [], removed: a.some(x => x.thinking) };
  if (!now) return { result: 'unchecked', blocks: [] };
  if (ma && ma !== mb && (!READS[mb].split(' ').includes(ma) || !old)) return { result: old ? 'unreadable' : 'unchecked', blocks: old ? all.map(x => x.path) : [], from: ma };
  if ([...a, ...b].some(x => x.type === 'compaction')) return { result: 'compacted', blocks: [] };
  // Content before each thinking block, without the thinking blocks themselves.
  const A = a.slice(0, replyFrom).filter(x => !x.thinking), full = a.filter(x => !x.thinking), C = b.filter(x => !x.thinking), eq = (x, y) => x && y && x.section === y.section && x.role === y.role && x.equal === y.equal;
  let first = 0; while (first < full.length && eq(full[first], C[first])) first++;
  const before = (x, t) => { let n = 0; for (const y of x) { if (y === t) return n; if (!y.thinking) n++; } return n; };
  const seq = a.filter(x => x.thinking), order = seq.map(id), bad = []; let broken = false, prev = null, fresh = null, gap = false;
  for (const t of all) {
    const k = order.indexOf(id(t)), at = before(b, t); let ok = true;
    if (k < 0 && a.length > replyFrom) break;
    if (k >= 0) { const p = before(a, seq[k]); ok = p === at && first >= p; if (prev !== null && prev !== k - 1 && !(prev === -1)) { ok = false; gap = true; } prev = k; }
    else { // The answer to the first request. Anything later has a prefix that these two requests do not show.
      if (fresh === null) fresh = t.message; if (t.message !== fresh) break;
      ok = at >= A.length && first >= A.length; if (prev !== null && prev !== -1 && prev !== order.length - 1) { ok = false; gap = true; } prev = -1;
    }
    if (broken && gap) ok = false;
    if (!ok) { bad.push(t.path); broken = true; }
  }
  const result = !bad.length ? 'fine' : setting === 'drop_block' ? 'dropped' : setting === 'error' ? 'error' : now;
  return { result, blocks: bad, checked: all.length, gap };
}

export function compareRequests(A, B, reply) {
  for (const [r, n] of [[A, 'first'], [B, 'second']]) if (!isRequest(r)) throw new Error(`The ${n} text is not a request of the Messages API: it has no \`messages\` list.`);
  const ma = nameOf(A.model), mb = nameOf(B.model), named = refersTo(A.messages), sent = blocks(A, named), b = blocks(B, named), answer = reply ? list(reply.content).map((x, j) => item('messages', `answer.content.${j}`, x, { role: 'assistant', message: (A.messages || []).length })) : [];
  const a = [...sent, ...answer], of = (x, k) => x.filter(y => y.section === k), appends = APPENDS.test(mb || '');
  const settings = settingChanges(A, B, ma, mb), messages = messageChanges(of(a, 'messages'), of(b, 'messages'), answer.length ? of(sent, 'messages').length : 0);
  const changes = [...toolChanges(of(sent, 'tools'), of(b, 'tools'), appends).map(x => ({ section: 'tools', ...x })), ...systemChanges(of(sent, 'system'), of(b, 'system'), appends).map(x => ({ section: 'system', ...x })), ...messages.map(({ at, ...x }) => ({ section: 'messages', ...x }))];
  const thinking = checkThinking(B, a, b, sent.length, ma, mb), cache = readCache(A, B, sent, b, settings, mb, thinking.result === 'dropped' ? thinking.blocks[0] : null);
  return { model: mb, changes, settings, cache, thinking, append_only: !changes.length, ...words({ mb, changes, settings, cache, thinking, reply: !!reply, servers: B.mcp_servers?.length }) };
}

// ---- The result in words, for the page, the program and agents
function words({ mb, settings, cache: c, thinking: t, reply, servers }) {
  const name = mb ? title(mb) : 'This model', usd = x => (x >= .01 ? `$${x.toFixed(2)}` : x >= .0001 ? `$${x.toFixed(4)}` : 'less than $0.0001');
  const about = [], hits = { hit: `The cache is read, about ${num(c.tokens_read)} tokens.`, part: `The cache is read only in part: about ${num(c.tokens_read)} of ${num(c.tokens_written)} tokens.`, miss: 'The cache is not read.', off: c.why };
  let cacheText = hits[c.result];
  if (c.result === 'part' || c.result === 'miss') {
    if (c.extra_usd) cacheText += ` That costs about ${usd(c.extra_usd)} more for this one request.`;
    if (c.too_far) about.push(`The breakpoint is ${c.too_far.blocks} blocks after the last cache entry (\`${c.too_far.entry}\`), and Claude looks back over ${WINDOW} at most, its own block included. Set a second \`cache_control\` in between, or on every turn.`);
    if (c.misplaced && c.misplaced.tokens >= (c.minimum || 0)) about.push(`The first ${num(c.misplaced.tokens)} tokens or so stay the same, but no breakpoint is there. Set \`cache_control\` on \`${c.misplaced.path}\` too, the last block before the change.`);
    if (c.pictures) about.push('Only one of the two requests has images. Adding the first image, or removing the last, drops the cached messages.');
  }
  if (c.result === 'off' && !c.why.startsWith('The first request marks')) about.push(`Set \`"cache_control": {"type": "ephemeral"}\` at the top level of the request, and the breakpoint moves along with the conversation.`);
  if (c.too_short === 'maybe') about.push(`The marked part has about ${num(c.tokens_written)} tokens by our estimate. ${name} caches from ${num(c.minimum)} tokens on, so check \`cache_creation_input_tokens\` in the answer.`);
  if (c.result === 'hit') about.push('That holds if the second request starts within 5 minutes of the first, or within an hour with `"ttl": "1h"`. If `cache_read_input_tokens` is still 0, look at the time between them, the workspace and the beta headers.');
  const maybe = settings.filter(x => !x.sure); if (maybe.length && c.result === 'hit') about.push(`${maybe.map(x => `\`${x.path}\``).join(' and ')} changed, which can drop the cached messages as well.`);
  const where = t.blocks.length ? `\`${t.blocks[0]}\`${t.blocks.length > 1 ? ` and ${t.blocks.length - 1} more` : ''}` : '';
  const thinkingText = {
    fine: 'The thinking blocks we can check are still valid.', none: t.removed ? 'The second request has no thinking blocks any more. That is no error, but Claude works without its earlier reasoning.' : 'There are no thinking blocks in the second request, so nothing can fail here. If your code removes them, Claude works without its earlier reasoning.',
    unchecked: t.from ? `${title(t.from)} does not tie its thinking blocks to the conversation, so ${name} does not check them.` : `${name} does not check whether thinking blocks still fit the conversation.`,
    unreadable: `${name} cannot read the thinking of ${t.from ? title(t.from) : 'the other model'}. The API drops it without an error.`,
    compacted: 'There is a compaction block. We do not check thinking blocks around it.', refused: '`block_binding` with thinking switched off is a 400 on every model.',
    error: `${name} answers with a 400: “The block is bound to a different conversation”. The first invalid block is ${where}.`,
    possible: `${name} can answer with a 400: “The block is bound to a different conversation”. Or it lets the block through, and Claude relies on reasoning about text that has changed. The first invalid block is ${where}.`,
    dropped: `\`drop_block\` is set, so there is no error. The API drops ${t.blocks.length} thinking block${s(t.blocks.length)}, from ${where} on, and the cache is lost from there.`,
  }[t.result];
  if (c.forgot && c.result !== 'hit' && c.result !== 'off') about.push(`${name} forgets the thinking of earlier turns when new text of the user arrives. The cache is lost from the first forgotten block on. Opus 4.5, Sonnet 4.6 and later models keep it.`);
  if (servers) about.push(`The tools of an MCP server are not in your request. If the server changes its list, cache and thinking blocks are hit as well. You can [pin the list](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector#pin-mcp-tool-list).`);
  const failing = ['error', 'possible', 'dropped'].includes(t.result);
  if (failing && t.gap) about.push('A thinking block in the middle is missing. You can leave out the oldest ones, the newest ones or all of them, but none in between.');
  if (t.result === 'fine' && !reply) about.push('We do not see the answer to the first request. Paste it between the two requests, and we check that your code sends it back unchanged.');
  return { cache_text: cacheText, thinking_text: thinkingText, notes: about, repair: failing && t.result !== 'dropped' ? { header: 'anthropic-beta: thinking-binding-controls-2026-08-01', body: { thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } } } } : null };
}

// Anything pasted or logged. Two requests are compared as they are. In a longer log each request is compared with the latest one of its conversation.
export function comparePasted(...texts) {
  const found = texts.filter(x => x && x.trim()).map(readLog), all = [];
  for (const x of found.flatMap(f => f.items)) if (x.request) all.push({ request: x.request }); else if (all.length) all.at(-1).reply = x.response;
  if (all.length < 2) throw new Error(!found.length ? 'Paste two requests of the same conversation, one after the other.' : all.length ? 'We found only one request. The next one of the same conversation is needed too.' : found.some(f => f.bad) ? 'This is not JSON. We need the bodies of two requests as your code sends them.' : 'We found no request. A request of the Messages API has a `messages` list.');
  const pair = (i, j) => ({ first: i + 1, second: j + 1, ...compareRequests(all[i].request, all[j].request, all[i].reply) });
  if (all.length === 2) return [pair(0, 1)];
  for (const x of all) { x.keys = x.request.messages.map(m => m?.role + flat(list(m?.content).filter(b => !isThinking(b)))); x.has = new Set(x.keys); }
  const out = [];
  for (let j = 1; j < all.length; j++) {
    const end = Math.max(0, j - 300); let i = j - 1;
    while (i >= end && !all[j].has.has(all[i].keys.at(-1))) i--;
    if (i < end) { i = j - 1; while (i >= end && all[i].keys[0] !== all[j].keys[0]) i--; }
    if (i >= end) out.push(pair(i, j));
  }
  if (!out.length) throw new Error(`We found ${all.length} requests, and no two of the same conversation.`);
  return out;
}
export const needsWork = r => ['part', 'miss', 'off'].includes(r.cache.result) || ['error', 'possible', 'dropped', 'refused'].includes(r.thinking.result) || r.changes.length > 0;
