// Conversations that the Claude API refuses: finds what is wrong in `messages` and puts it right.
// Rules: https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls, .../make-tool-calls-async, .../build-with-claude/working-with-messages and
// .../mid-conversation-system-messages, read on 27 December 2026. Messages as quoted in public reports.
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x), blocks = c => (typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : isObj(c) ? [c] : []);
const s = n => (n === 1 ? '' : 's'), thinks = b => b?.type === 'thinking' || b?.type === 'redacted_thinking', isCall = b => b?.type === 'tool_use', isResult = b => b?.type === 'tool_result';
const GOODID = /^[a-zA-Z0-9_-]+$/, clone = x => structuredClone(x);
export const LOST = 'No result: the run stopped before this tool finished. Whether it had an effect is not known.';
export const CUT = 'The start of this conversation is not included.';
const noPrefill = model => !model || !/claude-(?:3|instant|2)|-4(?:-[015])?(?:$|-\d{8}|@|-v\d)/.test(model);

// Runs of messages with the same role count as one turn: the API puts them together.
function turns(messages) {
  const out = [];
  messages.forEach((m, i) => { const t = out.at(-1); if (t && t.role === m.role && m.role !== 'system') t.to = i; else out.push({ role: m.role, from: i, to: i }); });
  return out;
}
const inTurn = (messages, t) => { const out = []; if (t) for (let i = t.from; i <= t.to; i++) blocks(messages[i].content).forEach((b, j) => out.push({ b, i, j })); return out; };

export function historyFaults(messages, { model } = {}) {
  const out = [], no = (at, message, code) => out.push({ at, message, code });
  if (!Array.isArray(messages) || !messages.length) return [{ at: 'messages', message: 'messages: at least one message is required', code: 'none' }];
  const T = turns(messages), seen = new Set(), running = new Set(), last = messages.length - 1;
  messages.forEach((m, i) => {
    const all = m.content === '' ? [] : blocks(m.content);
    if (m.role === 'system') return;
    if (!all.length && !(m.role === 'assistant' && i === last)) no(`messages.${i}`, m.role === 'user' ? `messages.${i}: user messages must have non-empty content` : `messages.${i}: all messages must have non-empty content except for the optional final assistant message`, 'empty');
    all.forEach((b, j) => {
      if (b?.type !== 'text') return;
      if (!b.text) no(`messages.${i}.content.${j}`, 'messages: text content blocks must be non-empty', 'blank'); else if (!b.text.trim()) no(`messages.${i}.content.${j}`, 'messages: text content blocks must contain non-whitespace text', 'blank');
    });
  });
  if (T[0].role === 'assistant') no('messages.0', 'messages: first message must use the "user" role', 'first');
  T.forEach((t, n) => {
    const mine = inTurn(messages, t);
    if (t.role === 'assistant') {
      if (thinks(mine.at(-1)?.b)) no(`messages.${t.to}`, `messages.${t.to}: The final block in an assistant message cannot be \`${mine.at(-1).b.type}\`.`, 'thinking');
      for (const { b, i, j } of mine) {
        if (isResult(b)) no(`messages.${i}.content.${j}`, `messages.${i}: \`tool_result\` blocks can only be in \`user\` messages`, 'role');
        if (!isCall(b)) continue;
        if (!GOODID.test(b.id || '')) no(`messages.${i}.content.${j}.id`, `messages.${i}.content.${j}.tool_use.id: String should match pattern '^[a-zA-Z0-9_-]+$'`, 'id');
        if (seen.has(b.id)) no(`messages.${i}.content.${j}`, `messages.${i}.content.${j}: \`tool_use\` ids must be unique`, 'twice'); seen.add(b.id);
        if (!isObj(b.input)) no(`messages.${i}.content.${j}.input`, `messages.${i}.content.${j}.tool_use.input: ${b.input === undefined ? 'Field required' : 'Input should be an object'}`, 'input');
      }
      const calls = mine.filter(x => isCall(x.b)); if (!calls.length) return;
      const next = T[n + 1], after = next?.role === 'user' ? inTurn(messages, next) : [], lead = after.slice(0, after.findIndex(x => !isResult(x.b)) < 0 ? after.length : after.findIndex(x => !isResult(x.b)));
      const missing = calls.filter(c => !lead.some(x => x.b.tool_use_id === c.b.id)), late = missing.length > 0 && missing.every(c => after.some(x => isResult(x.b) && x.b.tool_use_id === c.b.id));
      if (missing.length) no(`messages.${calls[0].i}`, `messages.${calls[0].i}: \`tool_use\` ids were found without \`tool_result\` blocks immediately after: ${missing.map(c => c.b.id).join(', ')}. Each \`tool_use\` block must have a corresponding \`tool_result\` block in the next message.`, late ? 'order' : 'open');
    }
    if (t.role === 'user') {
      const calls = new Set(T[n - 1]?.role === 'assistant' ? inTurn(messages, T[n - 1]).filter(x => isCall(x.b)).map(x => x.b.id) : []), had = new Set();
      for (const { b, i, j } of mine) {
        if (isCall(b)) no(`messages.${i}.content.${j}`, `messages.${i}: \`tool_use\` blocks can only be in \`assistant\` messages`, 'role');
        if (!isResult(b)) continue;
        if (had.has(b.tool_use_id)) no(`messages.${i}.content.${j}`, `messages.${i}.content.${j}: each tool_use must have a single result. Found multiple \`tool_result\` blocks with id: ${b.tool_use_id}`, 'double');
        else if (!calls.has(b.tool_use_id) && !running.has(b.tool_use_id)) no(`messages.${i}.content.${j}`, `messages.${i}.content.${j}: unexpected \`tool_use_id\` found in \`tool_result\` blocks: ${b.tool_use_id}. Each \`tool_result\` block must have a corresponding \`tool_use\` block in the previous message.`, 'stray');
        had.add(b.tool_use_id); if (b.status === 'running') running.add(b.tool_use_id); else running.delete(b.tool_use_id);
      }
    }
    if (t.role === 'system' && blocks(messages[t.from].content).length) {
      const before = T[n - 1], ok = before && (before.role === 'user' || (before.role === 'assistant' && /_tool_result$/.test(inTurn(messages, before).at(-1)?.b.type || ''))) && (!T[n + 1] || T[n + 1].role === 'assistant');
      if (!ok) no(`messages.${t.from}`, `messages.${t.from}: a system message must directly follow a user turn, and an assistant turn or nothing may come after it`, 'system');
    }
  });
  const end = messages[last], tail = blocks(end.content).at(-1);
  if (end.role === 'assistant' && !blocks(end.content).some(isCall) && !blocks(end.content).some(b => /^(server|mcp)_tool_use$/.test(b?.type))) {
    if (noPrefill(model)) no(`messages.${last}`, 'This model does not support assistant message prefill. The conversation must end with a user message.', 'end');
    else if (tail?.type === 'text' && tail.text.trim() && /\s$/.test(tail.text)) no(`messages.${last}`, 'messages: final assistant content cannot end with trailing whitespace', 'space');
  }
  return out;
}

export function fixHistory(input, { model } = {}) {
  let messages = clone(input).map(m => ({ ...m, content: m.content })), first = Infinity; const changes = [], by_hand = [], say = (at, what) => changes.push({ at, what });
  const from = new Map(messages.map((m, i) => [m, i])), at = m => (from.has(m) ? `messages.${from.get(m)}` : 'the added message'), put = (m, list) => { m.content = list; }, lost = m => { first = Math.min(first, messages.indexOf(m)); };
  for (const m of messages) if (typeof m.content !== 'string' && !Array.isArray(m.content)) m.content = blocks(m.content);

  // 1. Ids: one of its own for every call, in the letters that the API takes
  const seen = new Set(); let count = 0;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]; if (m.role !== 'assistant' || !Array.isArray(m.content)) continue;
    m.content.forEach((b, j) => {
      if (!isCall(b)) return; const old = b.id; let id = `${old ?? ''}`.replace(/[^a-zA-Z0-9_-]/g, '_') || `toolu_repaired_${++count}`;
      if (seen.has(id)) { do id = `${id.replace(/_again\d+$/, '')}_again${++count}`; while (seen.has(id)); }
      seen.add(id); if (id === old) return;
      b.id = id; lost(m); say(`${at(m)}.content.${j}`, GOODID.test(old || '') ? `the id ${old} was used twice: now ${id}` : `the id ${JSON.stringify(old)} has letters that the API refuses: now ${id}`);
      let k = i; while (messages[k + 1]?.role === 'assistant') k++;
      for (k++; k < messages.length && !(messages[k].role === 'assistant' && blocks(messages[k].content).some(x => isCall(x) && x.id === old)); k++) for (const x of blocks(messages[k].content)) if (isResult(x) && x.tool_use_id === old) x.tool_use_id = id;
    });
  }
  // The input of a call is an object, also when the tool has no parameters. PHP writes {} as [], others keep the text
  for (const m of messages) if (m.role === 'assistant' && Array.isArray(m.content)) m.content.forEach((b, j) => {
    if (!isCall(b) || isObj(b.input)) return; const old = b.input; let now = null;
    if (old === undefined || old === null || old === '' || (Array.isArray(old) && !old.length)) now = {}; else if (typeof old === 'string') try { const y = JSON.parse(old); if (isObj(y)) now = y; else if (y === null || (Array.isArray(y) && !y.length)) now = {}; } catch { /* cut off: kept as text below */ }
    b.input = now || { value: old }; if (!now) lost(m);
    say(`${at(m)}.content.${j}`, `the input of ${b.name || b.id} was ${old === undefined ? 'missing' : JSON.stringify(old).slice(0, 60)}: now ${now ? 'an object' : 'an object that holds it, please look at it'}`);
  });
  for (let round = 0, was = -1; round < 5 && was !== changes.length; round++) { // One repair can open the way for the next
  was = changes.length;
  // 2. System messages that stand between a call and its result go behind the result
  for (let i = 1; i < messages.length - 1; i++) if (messages[i].role === 'system' && messages[i + 1].role === 'user') {
    let k = i; while (messages[k + 1]?.role === 'user') k++; const [m] = messages.splice(i, 1); messages.splice(k, 0, m); say(at(m), `the system message moved behind the user turn, to where the API takes it`); i = k;
  }
  // 3. Every call gets one result, right behind it
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role !== 'assistant') continue;
    let e = i; while (messages[e + 1]?.role === 'assistant') e++;
    const calls = messages.slice(i, e + 1).flatMap(m => blocks(m.content).filter(isCall).map(b => ({ b, m })));
    if (!calls.length) { i = e; continue; }
    let u = e + 1, f = e + 1; while (messages[f]?.role === 'user') f++;
    const results = [], wrong = [];
    for (const { b, m } of calls) {
      let own = [], far = null;
      for (let k = u; k < messages.length; k++) for (const x of blocks(messages[k].content)) if (isResult(x) && x.tool_use_id === b.id) { if (k < f) own.push({ x, k }); else if (!far && !own.length) far = { x, k }; }
      if (own.length > 1) { // Keep one, with everything the others hold
        const keep = own[0].x, rest = own.slice(1); keep.content = [keep, ...rest.map(o => o.x)].flatMap(x => blocks(x.content)); if (rest.at(-1).x.status) keep.status = rest.at(-1).x.status; else delete keep.status;
        for (const o of rest) messages[o.k].content = messages[o.k].content.filter(x => x !== o.x); lost(messages[own[0].k]); say(at(messages[own[0].k]), `${own.length} results for ${b.id}: put together into one`);
      }
      if (own.length) { results.push(own[0].x); continue; }
      if (far) { messages[far.k].content = messages[far.k].content.filter(x => x !== far.x); results.push(far.x); wrong.push([`the result of ${b.id} came later, in ${at(messages[far.k])}: moved to right behind the call`]); continue; }
      const made = { type: 'tool_result', tool_use_id: b.id, content: LOST, is_error: true }; results.push(made); wrong.push([`${b.name || 'the call'} (${b.id}) has no result: one added that says so`, m]);
      if (e === messages.length - 1) by_hand.push({ at: at(m), what: `The conversation ends with the call of ${b.name || b.id}. If your program can still run the tool, put the real result in the place of ours.` });
    }
    if (u === f) { messages.splice(u, 0, { role: 'user', content: [] }); f++; }
    const flat = messages.slice(u, f).flatMap(m => blocks(m.content)), start = flat.slice(0, results.length), tidy = start.every(isResult) && results.every(r => start.includes(r));
    if (!tidy) {
      for (let k = u; k < f; k++) if (Array.isArray(messages[k].content)) messages[k].content = messages[k].content.filter(x => !results.includes(x));
      const moved = flat.some(x => results.includes(x)), m = messages[u]; put(m, [...results, ...blocks(m.content)]);
      if (moved && !wrong.length) say(at(m), 'tool results moved to the front, before the text');
    }
    for (const [what, m] of wrong) { say(at(messages[i]), what); if (m) lost(messages[u]); }
    i = f - 1;
  }
  // 4. Results without a call
  let before = new Set(); const open = new Set();
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === 'assistant') { if (messages[i - 1]?.role !== 'assistant') before = new Set(); blocks(m.content).filter(isCall).forEach(b => before.add(b.id)); }
    if (!Array.isArray(m.content)) continue;
    const bad = m.content.filter(b => (m.role === 'assistant' && isResult(b)) || (m.role === 'user' && (isCall(b) || (isResult(b) && !before.has(b.tool_use_id) && !open.has(b.tool_use_id)))));
    for (const b of m.content) if (isResult(b) && !bad.includes(b)) { if (b.status === 'running') open.add(b.tool_use_id); else open.delete(b.tool_use_id); }
    if (!bad.length) continue;
    lost(m); m.content = m.content.filter(b => !bad.includes(b)); for (const b of bad) say(at(m), isResult(b) ? `the result for ${b.tool_use_id} removed: the call that it answers is not in the conversation` : `a call in a user message removed`);
  }
  // 5. Empty texts and messages
  for (const m of messages) {
    if (m.role === 'system') continue; const all = blocks(m.content), good = all.filter(b => !(b?.type === 'text' && !`${b.text ?? ''}`.trim()));
    if (good.length < all.length) { lost(m); say(at(m), `${all.length - good.length} empty text${s(all.length - good.length)} removed`); put(m, good); }
  }
  // An answer that stops after its reasoning
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]; if (m.role !== 'assistant' || messages[i + 1]?.role === 'assistant' || !thinks(blocks(m.content).at(-1))) continue;
    let k = i, n = 0; while (messages[k]?.role === 'assistant' && Array.isArray(messages[k].content)) { while (thinks(messages[k].content.at(-1))) { messages[k].content = messages[k].content.slice(0, -1); n++; } if (messages[k].content.length) break; k--; }
    lost(m); say(at(m), `${n} thinking block${s(n)} at the end of the answer removed`);
  }
  // 6. Reasoning that belongs to what was there before the change
  if (first < Infinity) {
    let n = 0; for (const m of messages.slice(first)) if (m.role === 'assistant' && Array.isArray(m.content)) { const kept = m.content.filter(b => !thinks(b)); n += m.content.length - kept.length; m.content = kept; }
    if (n) say(at(messages[first]), `${n} thinking block${s(n)} after this point removed: they are bound to the conversation as it was`);
  }
  const empty = messages.filter(m => m.role !== 'system' && !blocks(m.content).length); for (const m of empty) if (from.has(m)) say(at(m), `the ${m.role} message removed: nothing is left in it`);
  if (empty.length) messages = messages.filter(m => !empty.includes(m)); first = Infinity;
  if (messages.find(m => m.role !== 'system')?.role === 'assistant') { const m = { role: 'user', content: CUT }; messages.unshift(m); say(at(m), 'a user message put first: a conversation cannot start with an answer'); }
  }
  // 7. The end
  const end = messages.at(-1);
  if (end?.role === 'assistant' && !blocks(end.content).some(b => isCall(b) || /^(server|mcp)_tool_use$/.test(b?.type))) {
    if (noPrefill(model)) by_hand.push({ at: at(end), what: 'The conversation ends with an answer of Claude. Add the next user message.' });
    else { const b = blocks(end.content).at(-1); if (b?.type === 'text' && /\s$/.test(b.text)) { if (typeof end.content === 'string') end.content = end.content.trimEnd(); else b.text = b.text.trimEnd(); say(at(end), 'spaces at the end removed'); } }
  }
  if (!messages.length) by_hand.push({ at: 'messages', what: 'Nothing is left of the conversation. Add a user message.' });
  return { messages: changes.length ? messages : clone(input), changes, by_hand };
}

// OpenAI's form (tool_calls, role "tool") in Claude's blocks
const parse = x => { if (isObj(x)) return x; try { const y = JSON.parse(x); return isObj(y) ? y : y === null || (Array.isArray(y) && !y.length) ? {} : { value: y }; } catch { return x ? { value: x } : {}; } };
function claude(messages) {
  if (!messages.some(m => m?.role === 'tool' || m?.role === 'developer' || Array.isArray(m?.tool_calls))) return null;
  return messages.map(m => {
    if (m.role === 'tool') return { role: 'user', content: [{ type: 'tool_result', tool_use_id: m.tool_call_id, content: m.content ?? '' }] };
    if (m.role === 'assistant' && Array.isArray(m.tool_calls)) return { role: 'assistant', content: [...blocks(m.content ?? []).filter(b => b.type !== 'text' || b.text), ...m.tool_calls.map(c => ({ type: 'tool_use', id: c.id, name: c.function?.name || c.name, input: parse(c.function?.arguments ?? c.args) }))] };
    return { role: m.role === 'developer' ? 'system' : m.role, content: m.content ?? '' };
  });
}
// Takes the body of a request, a list of messages, one JSON object per line (a log of requests, or a session file of Claude Code), or a text with one of them
export function readHistory(x) {
  if (typeof x === 'string') {
    try { x = JSON.parse(x); } catch (e) {
      const lines = x.split('\n').map(l => l.trim()).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } });
      if (lines.length < 2 || lines.some(l => !isObj(l))) throw new Error(`This is not valid JSON. ${e.message}`);
      const full = lines.filter(l => Array.isArray(l.messages) || Array.isArray(l.body?.messages)); x = full.length ? full.at(-1) : lines;
    }
  }
  if (isObj(x) && !Array.isArray(x.messages)) x = [x.body, x.request, x.params, x.state?.values, x.values].find(y => Array.isArray(y?.messages)) || x;
  const body = isObj(x) ? x : null; let list = body ? body.messages : x;
  if (!Array.isArray(list)) throw new Error('No messages were found. Paste the body of a request to Claude, or its list of messages.');
  list = list.filter(isObj); const session = !body && list.some(m => !m.role && isObj(m.message));
  if (session) { // One line per block: the blocks of one answer carry the same id
    const own = new Map(), all = [], main = list.some(m => isObj(m.message) && !m.isSidechain); // The file of a subagent is all sidechain
    for (const { message: m, isSidechain } of list) {
      if (!isObj(m) || !m.role || (isSidechain && main)) continue; const old = m.role === 'assistant' && m.id ? own.get(m.id) : null;
      if (old) old.content.push(...blocks(m.content)); else { const n = { role: m.role, content: m.role === 'assistant' ? [...blocks(m.content)] : m.content }; all.push(n); if (m.id) own.set(m.id, n); }
    }
    list = all;
  }
  list = list.filter(m => m.role);
  if (!list.length) throw new Error('No messages were found. Each one needs a "role" and a "content".');
  const other = claude(list); let messages = other || list, system = null;
  if (messages[0]?.role === 'system') { const k = messages.findIndex(m => m.role !== 'system'); system = messages.slice(0, k < 0 ? messages.length : k); messages = messages.slice(system.length); }
  return { body, messages, converted: !!other, session, system, model: typeof body?.model === 'string' ? body.model : undefined };
}
export function repairHistory(input, { model } = {}) {
  const r = readHistory(input), real = f => (r.body || f.code !== 'end') && !(r.session && f.code === 'order'); model = model || r.model; const refused = historyFaults(r.messages, { model }).filter(real), f = fixHistory(r.messages, { model }), left = historyFaults(f.messages, { model }).filter(real); // A bare list may well end with an answer, and Claude Code puts the lines of its file in order before it sends them
  if (r.session) f.by_hand = f.by_hand.filter(b => !/ends with an answer/.test(b.what));
  if (r.system?.length) f.by_hand.unshift({ at: 'messages.0', what: 'The first message has the role "system". Claude takes the first instructions in the field "system" of the request, next to "messages".' });
  return { model: model || null, messages_read: r.messages.length, converted: r.converted, refused, changes: f.changes, by_hand: f.by_hand, left, fixed: r.body ? { ...r.body, messages: f.messages } : f.messages };
}
