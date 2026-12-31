// Source code that asks an OpenAI model that ends: the new model name AND the settings that go with it, written into the code.
// Reads the code as text: no model, no network. It changes a call only when it can read the whole of it. Everything else is listed with the reason.
import { baseOf, openaiStatus, toCurrent } from './openai-models.js';

const ID = /^(openai[:/])?((?:gpt-|chatgpt-|o[134](?![\w])|o[134]-(?:mini|pro|preview|deep))[\w.-]*|ft:[\w.:-]+)$/;
// Requests that go elsewhere: other names, other dates. Azure counts for the whole file. An address counts where a client or a call is given one.
const AZURE = /AzureOpenAI|AzureChatOpenAI|azure_endpoint|azure_deployment|openai\.azure\.com|api_type\s*=\s*["']azure/gi, SET = /\bopenai\s*\.\s*(?:api_base|base_url)\s*=(?!=)\s*(?!None|["']https:\/\/api\.openai\.com)/g;
const ADDRESS = /^(openai_api_base|openai_base_url|base_?url|api_base|baseURL|basePath|base_path|configuration)$/, OPENAI_ADDRESS = /^(None|null|undefined|[rf]?["'`]https:\/\/api\.openai\.com.*)$/s;

// ---------- reading ----------
function read(src, py) { // what every character is: 0 code, 1 text in quotes, 2 comment; the quoted texts; and the bracket around each place
  const kind = new Uint8Array(src.length), texts = [], owner = new Int32Array(src.length).fill(-1), pair = new Map(), stack = [];
  const mark = (a, b, k) => kind.fill(k, a, Math.min(b, src.length));
  const quoted = i => { // the end of the text that starts at i
    const q = src[i], long = py && src.startsWith(q.repeat(3), i), raw = py && /[rR]/.test(src.slice(Math.max(0, i - 2), i).match(/[a-zA-Z]*$/)[0]);
    let k = i + (long ? 3 : 1);
    for (; k < src.length; k++) {
      if (src[k] === '\\') { k++; continue; }
      if (long ? src.startsWith(q.repeat(3), k) : src[k] === q) return k + (long ? 3 : 1);
      if (src[k] === '\n' && !long && q !== '`') return k;
      if (q === '`' && src.startsWith('${', k)) { let deep = 1; for (k += 2; k < src.length && deep; k++) { if (/["'`]/.test(src[k])) k = quoted(k) - 1; else if (src[k] === '{') deep++; else if (src[k] === '}') deep--; } k--; }
    }
    return src.length + (raw ? 0 : 0);
  };
  let last = ''; // the last character of code that is not a space, to tell a division from a pattern
  for (let i = 0; i < src.length; i++) {
    const c = src[i]; owner[i] = stack.length ? stack.at(-1) : -1;
    const line = py ? c === '#' : c === '/' && src[i + 1] === '/', block = !py && c === '/' && src[i + 1] === '*';
    if (line || block) { const e = block ? src.indexOf('*/', i + 2) : src.indexOf('\n', i), to = e < 0 ? src.length : block ? e + 2 : e; mark(i, to, 2); owner.fill(owner[i], i, to); i = to - 1; continue; }
    if (c === '"' || c === "'" || (!py && c === '`')) {
      const e = quoted(i), three = py && src.startsWith(c.repeat(3), i) ? 3 : 1, f = py && /(?<![\w])[rRbB]?[fF][rR]?$/.test(src.slice(Math.max(0, i - 3), i));
      texts.push({ s: i, e, from: i + three, to: e - three, open: f || (c === '`' && src.slice(i, e).includes('${')) }); mark(i, e, 1); owner.fill(owner[i], i, e); i = e - 1; last = '"'; continue;
    }
    if (!py && c === '/' && /[(,=:[!&|?{};\n]|^$/.test(last)) { const m = /^\/(?:\\.|\[(?:\\.|[^\]\n])*\]|[^/\n\\[])+\/[a-z]*/.exec(src.slice(i, i + 400)); if (m) { mark(i, i + m[0].length, 1); i += m[0].length - 1; last = '"'; continue; } }
    if ('([{'.includes(c)) stack.push(i); else if (')]}'.includes(c) && stack.length) { const o = stack.pop(); pair.set(o, i); owner[i] = o; }
    if (!/\s/.test(c)) last = c;
  }
  return { src, py, kind, texts, owner, pair };
}
function parts(r, open) { // the arguments of a call, or the entries of an object
  const { src, kind, owner, pair, py } = r, end = pair.get(open), out = []; if (end === undefined) return null;
  const cut = (a, b) => {
    const at = a; while (a < b && (kind[a] === 2 || /\s/.test(src[a]))) a++; let e = b; while (e > a && (kind[e - 1] === 2 || /\s/.test(src[e - 1]))) e--;
    if (a >= e) return; const p = { s: a, e, after: b, before: at, key: null }, call = src[open] === '(' && py;
    const m = (call ? /^([A-Za-z_]\w*)\s*=(?!=)\s*/ : /^(?:(["'])([\w-]+)\1|([A-Za-z_$][\w$]*))\s*:\s*/).exec(src.slice(a, e));
    if (src.startsWith('**', a) || src.startsWith('...', a)) p.star = src.slice(a, e).replace(/^(\*\*|\.\.\.)/, '');
    else if (m) { p.key = call ? m[1] : m[2] ?? m[3]; p.q = call ? '' : m[1] ?? ''; p.ks = a + (p.q ? 1 : 0); p.ke = p.ks + p.key.length; p.vs = a + m[0].length; p.ve = e; }
    else if (src[open] === '{' && !py && /^[A-Za-z_$][\w$]*$/.test(src.slice(a, e))) { p.key = src.slice(a, e); p.q = ''; p.ks = a; p.ke = e; p.vs = a; p.ve = e; p.short = true; } // { model }
    else { p.vs = a; p.ve = e; }
    out.push(p);
  };
  let a = open + 1; for (let i = open + 1; i < end; i++) if (src[i] === ',' && !kind[i] && owner[i] === open) { cut(a, i); a = i + 1; }
  cut(a, end); return out;
}
const lineOf = (src, i) => { let n = 1; for (let k = src.indexOf('\n'); k >= 0 && k < i; k = src.indexOf('\n', k + 1)) n++; return n; };
const slice = (r, a, b) => r.src.slice(a, b);
const literal = (r, a, b) => r.texts.find(t => t.s === a && t.e === b && !t.open) ?? null;

// ---------- where a model name comes from ----------
function sources(r, a, b, deep = 0, seen = new Set()) { // { ids: [quoted texts], open: [places that no text gives], env }
  const none = { ids: [], open: [], env: false }, value = slice(r, a, b), one = literal(r, a, b);
  if (one) return { ...none, ids: [one] };
  if (/^(None|null|undefined)$/.test(value)) return none;
  // os.getenv("MODEL", "gpt-4o"), process.env.MODEL || 'gpt-4o', a if b else c
  if (/\b(getenv|environ|env)\b/.test(value) || /\?\?|\|\||\?|\bif\b|\bor\b/.test(value)) {
    const ids = r.texts.filter(t => t.s >= a && t.e <= b && !t.open && ID.test(slice(r, t.from, t.to)));
    return ids.length ? { ids, open: [], env: /env/i.test(value) } : { ...none, open: [a] };
  }
  const m = /^(?:(self|cls|this)\.|([A-Za-z_$][\w$]*)\.)?([A-Za-z_$][\w$]*)$/.exec(value); if (!m || deep > 3 || seen.has(value)) return { ...none, open: [a] };
  seen.add(value); const [, self, base, name] = m, out = { ids: [], open: [], env: false }; let found = 0;
  const take = (s, e) => { found++; const x = sources(r, s, e, deep + 1, new Set(seen)); out.ids.push(...x.ids); out.open.push(...x.open); out.env ||= x.env; };
  const { src, kind, owner, py } = r, params = [];
  const until = i => { let k = i; for (; k < src.length; k++) { if (kind[k]) continue; if (owner[k] !== owner[i] && !r.pair.has(owner[k])) break; if ((src[k] === '\n' || src[k] === ';' || src[k] === ',' || ')]}'.includes(src[k])) && owner[k] === owner[i]) break; } while (k > i && (/\s/.test(src[k - 1]) || kind[k - 1] === 2)) k--; return k; };
  for (const h of src.matchAll(new RegExp(`(?<![\\w$.])((?:[\\w$]+\\.)*)${name.replace(/\$/g, '\\$')}(?![\\w$])\\s*(\\??:\\s*[\\w$.]+(?:\\[[^\\]\\n]*\\])?(?:\\s*\\|\\s*\\w+)*)?\\s*(=(?![=>])|,|\\)|:)`, 'g'))) {
    const at = h.index + h[0].length, sign = h[3], own = owner[h.index], pre = h[1]; if (kind[h.index]) continue;
    const head = own >= 0 ? src.slice(Math.max(0, own - 120), own) : '', def = own >= 0 && src[own] === '(' && (py ? /\bdef\s+(\w+)\s*(?:\[[^\]]*\])?\s*$/.exec(head) : /\b(?:function\s*([\w$]*)|(?:const|let)\s+([\w$]+)\s*=\s*(?:async\s*)?|(?<![\w$.])(?:async\s+)?([\w$]+))\s*(?:<[^>]*>)?\s*$/.exec(head)) && (py || /^\s*(?::[^={;]+)?\s*(\{|=>)/.test(src.slice((r.pair.get(own) ?? own) + 1, (r.pair.get(own) ?? own) + 80)));
    if (def && !pre) { // a parameter of a function
      if (self || base) continue;
      const fn = (py ? /\bdef\s+(\w+)/.exec(head.slice(head.lastIndexOf('def')))?.[1] : /([\w$]+)\s*(?:=\s*(?:async\s*)?)?$/.exec(head.replace(/\bfunction\s*$/, ''))?.[1]) ?? '';
      if (sign === '=') { let s = at; while (/\s/.test(src[s])) s++; take(s, until(s)); }
      params.push({ fn, own, name: src.slice(h.index, h.index + name.length) }); continue;
    }
    if (sign === '=' && (own < 0 || (!py && src[own] === '{'))) { // an assignment
      if (py ? (self ? pre !== self + '.' && pre !== '' : pre !== '') : self ? pre !== 'this.' && pre !== '' : pre !== '') continue;
      if (self && pre === '' && !/^[ \t]+$/.test(src.slice(src.lastIndexOf('\n', h.index) + 1, h.index))) continue;
      let s = at; while (/[ \t]/.test(src[s])) s++; if (!(self && src.slice(s, until(s)) === value)) take(s, until(s));
    } else if (sign === ':' && base && !pre && own >= 0 && src[own] === '{' && new RegExp(`\\b${base}\\b\\s*(?::[^=\\n]+)?=\\s*$`).test(head)) { let s = at; while (/\s/.test(src[s])) s++; take(s, until(s)); }
  }
  if (deep === 0 || !found) for (const p of params) { // what the callers in this file give to that parameter
    const names = (parts(r, p.own) ?? []).map(x => /^\*{0,2}([\w$]+)/.exec(src.slice(x.s, x.e))?.[1]).filter(x => x !== 'self' && x !== 'cls'), pos = names.indexOf(p.name), before = src.slice(0, p.own);
    const fn = p.fn === '__init__' ? [...before.matchAll(/^[ \t]*class\s+(\w+)/gm)].at(-1)?.[1] : p.fn; if (!fn || (!py && fn.length < 2)) continue;
    for (const c of src.matchAll(new RegExp(`(?<![\\w$])${fn.replace(/\$/g, '\\$')}\\s*\\(`, 'g'))) {
      const o = c.index + c[0].length - 1; if (kind[c.index] || o === p.own || /\b(def|function|class)\s+$/.test(src.slice(Math.max(0, c.index - 12), c.index))) continue;
      const args = parts(r, o) ?? [], x = args.find(q => q.key === p.name && py) ?? (args.slice(0, pos + 1).every(q => !q.key && !q.star) ? args[pos] : null); if (!x) continue;
      const t = literal(r, x.vs, x.ve); if (t) { out.ids.push(t); found++; } else if (slice(r, x.vs, x.ve) !== p.name) { const y = sources(r, x.vs, x.ve, deep + 2, new Set(seen)); if (y.ids.length || y.open.length) { found++; out.ids.push(...y.ids); out.open.push(...y.open); } }
    }
  }
  if (!found) out.open.push(a);
  return { ...out, ids: [...new Set(out.ids)] };
}

// ---------- the calls that we know ----------
const SNAKE = { maxTokens: 'max_tokens', topP: 'top_p', frequencyPenalty: 'frequency_penalty', presencePenalty: 'presence_penalty', topLogprobs: 'top_logprobs', modelName: 'model', model_name: 'model', engine: 'model', stopSequences: 'stop', stop_sequences: 'stop' };
const LLAMA = /from llama_index[\w.]*openai[\w.]* import [^\n]*(?<!\w)OpenAI\b/, LITE = /\b(?:from litellm import|import litellm)\b/, LANG = /langchain/i, AGENTS = /^[ \t]*from (?:langchain\.agents|langgraph\.prebuilt|deepagents)\b/m;
function goesTo(r, open) { // the address that a client or a call names, if it is not OpenAI's own
  const p = parts(r, open)?.find(x => ADDRESS.test(x.key ?? '')); if (!p) return null; let v = slice(r, p.vs, p.ve); if (/^\{/.test(v)) { if (!/base_?url|basePath/i.test(v)) return null; v = v.replace(/^[\s\S]*?(?:baseURL|basePath)\s*:\s*([^,}]+)[\s\S]*$/, '$1').trim(); }
  return OPENAI_ADDRESS.test(v) ? null : v.replace(/\s+/g, ' ').slice(0, 60);
}
function calls(r) { // [{ at, open, api: 'chat' | 'responses' | 'langchain' | 'langchain-js' | 'llamaindex' | 'litellm' | 'name' | 'no', why }]
  const { src, kind, py } = r, out = [], used = new Set();
  const add = (at, open, api, more) => { if (kind[at] || kind[open] || used.has(open) || r.pair.get(open) === undefined) return; used.add(open); out.push({ at, open, api, ...more }); };
  const find = (re, api, more) => { for (const m of src.matchAll(re)) { let o = m.index + m[0].length - 1; if (!py && src[o] === '(') { const k = o + 1 + /^\s*/.exec(src.slice(o + 1))[0].length; if (src[k] === '{') o = k; else if (api !== 'name' && api !== 'no') { if (!kind[m.index]) out.push({ at: m.index, open: o, api: 'no', why: 'The settings of this call are written elsewhere.', soft: true }); continue; } } add(m.index, o, api, more); } };
  find(/\.chat\s*\.\s*completions\s*(?:\.\s*with_raw_response\s*)?\.\s*(?:create|parse|stream)\s*\(/g, 'chat');
  find(/\bChatCompletion\s*\.\s*a?create\s*\(/g, 'chat', { old: true });
  find(/\.responses\s*\.\s*(?:create|parse|stream)\s*\(/g, 'responses');
  if (LANG.test(src) || !/^\s*(from|import)\b|\brequire\s*\(/m.test(src)) { find(py ? /(?<![\w.])ChatOpenAI\s*\(/g : /\bnew\s+ChatOpenAI\s*\(/g, py ? 'langchain' : 'langchain-js'); if (py) find(/(?<![\w.])init_chat_model\s*\(/g, 'langchain', { init: true }); }
  if (py && LLAMA.test(src)) find(/(?<![\w.])OpenAI\s*\(/g, 'llamaindex');
  if (py && LITE.test(src)) find(/(?<![\w.])(?:litellm\s*\.\s*)?a?completion\s*\(/g, 'litellm');
  // LangChain's agents take the name itself, "gpt-4o" or "openai:gpt-4o", and make the model from it. There is no place for a setting then.
  if (py && AGENTS.test(src)) find(/(?<![\w.])(?:create_agent|create_react_agent|create_deep_agent|SummarizationMiddleware|LLMToolSelectorMiddleware|LLMToolEmulator)\s*\(/g, 'agent');
  if (!py && /@ai-sdk\/openai/.test(src)) find(/(?<![\w$.])openai(?:\.responses)?\s*\(/g, 'name');
  if (py && /from pydantic_ai\b/.test(src)) find(/(?<![\w.])Agent\s*(?:\[[^\]\n]*\]\s*)?\(/g, 'name');
  if (py && /from agents import/.test(src) && !/\b(temperature|top_p)\s*=/.test(src)) find(/(?<![\w.])Agent\s*(?:\[[^\]\n]*\]\s*)?\(/g, 'name');
  find(/(?<!chat\s*)\.completions\s*\.\s*create\s*\(|\bopenai\s*\.\s*Completion\s*\.\s*a?create\s*\(/g, 'no', { why: 'This is the old Completions API. The new models answer only in Chat Completions and Responses, so the call needs another form.' });
  find(/\.assistants\s*\.\s*(?:create|update)\s*\(/g, 'no', { why: 'OpenAI’s Assistants API is off since 26 August 2026. The assistant has to move to the Responses API.' });
  // A request written as an object: { "model": …, "messages": … }
  for (const [open] of [...r.pair].sort((a, b) => a[0] - b[0])) if (src[open] === '{' && !used.has(open) && !kind[open]) {
    const body = src.slice(open, r.pair.get(open)); if (body.length > 20000 || !/\bmodel\b/.test(body) || !/\b(messages|input)\b/.test(body)) continue;
    const keys = parts(r, open)?.map(p => p.key) ?? []; if (keys.includes('model') && keys.includes('messages')) add(open, open, 'chat', { body: true }); else if (keys.includes('model') && keys.includes('input') && /responses/.test(src)) add(open, open, 'responses', { body: true });
  }
  return out.sort((a, b) => a.at - b.at);
}

// ---------- writing ----------
function plan(r, call) { // { edits, model, to, changes, notes } or { why }
  const { src, py } = r, list = parts(r, call.open) ?? [], js = call.api === 'langchain-js', lib = /^(langchain|llamaindex|litellm)/.test(call.api);
  if (call.api === 'no') return { why: call.why };
  const by = new Map(); for (const p of list) if (p.key) by.set(SNAKE[p.key] ?? p.key, p);
  let named = by.get('model'); const first = list[0], edits = [], notes = [], changes = [];
  if (!named && (call.api === 'name' || call.api === 'agent' || call.init || call.api === 'litellm') && first && !first.key && !first.star) named = first;
  const stars = list.filter(p => p.star); let from;
  if (!named) {
    if (stars.length) return { why: `The settings come from \`${stars[0].star.slice(0, 40)}\`.`, soft: true };
    if ((call.api === 'langchain' && !call.init) || js) { // LangChain then asks for gpt-3.5-turbo, which is off
      const k = py ? 'model' : 'model', q = src.includes("'") && !src.includes('"') ? "'" : py ? '"' : "'", v = `${q}gpt-6-luna${q}`, more = py ? `model=${v}, reasoning_effort=${q}none${q}` : `${k}: ${v}, reasoning: { effort: ${q}none${q} }`;
      edits.push({ at: call.open + 1, end: call.open + 1, text: first ? `${more}, ` : more }); return { edits, model: 'gpt-3.5-turbo', to: 'gpt-6-luna', unnamed: true, changes: ['The call named no model, so the library asked for `gpt-3.5-turbo`.'], notes: rest() };
    }
    return { why: null };
  }
  from = sources(r, named.vs, named.ve); const ids = from.ids.map(t => ({ t, id: slice(r, t.from, t.to) }));
  if (!ids.length) return { why: `The model name comes from \`${slice(r, named.vs, named.ve).replace(/\s+/g, ' ').slice(0, 60)}\`, which this file does not set.`, soft: true };
  const model = ids.filter(x => ID.test(x.id)), late = model.filter(x => ['off', 'soon'].includes(openaiStatus(bare(x.id)).state)); if (!late.length) return { why: null };
  const other = ids.filter(x => !late.includes(x)); if (other.length) return { ids: late.map(x => x.t.from), why: `The same call is used with \`${late[0].id}\` and with \`${other[0].id}\`. They take different settings.` };
  if (late.some(x => /^ft:/.test(x.id))) return { ids: late.map(x => x.t.from), why: 'Your own fine-tuned model. What it learned is not in a new model.' };
  const no = why => ({ why, ids: late.map(x => x.t.from) });
  if (late.some(x => /^openai\//.test(x.id)) && !['litellm', 'name'].includes(call.api)) return no('A name with `openai/` in front belongs to a gateway such as OpenRouter, which has its own dates.');
  // The request as the API would see it: which settings are there decides what changes.
  const text = k => { const p = by.get(k), t = p && literal(r, p.vs, p.ve); return t ? slice(r, t.from, t.to) : undefined; }, blank = p => /^(None|null|undefined|\[\]|NOT_GIVEN|openai\.NOT_GIVEN)$/.test(slice(r, p.vs, p.ve));
  const ask = id => { const b = { model: bare(id), ...(call.api === 'responses' ? { input: '' } : { messages: [] }) };
    for (const k of ['temperature', 'top_p', 'logprobs', 'top_logprobs', 'presence_penalty', 'frequency_penalty', 'stop', 'max_tokens', 'max_completion_tokens', 'prompt_cache_retention']) if (by.has(k)) b[k] = k === 'max_tokens' && lib ? undefined : 1;
    if (lib) delete b.max_tokens;
    for (const k of ['tools', 'functions']) if (by.has(k) && !blank(by.get(k))) b[k] = [1];
    if (by.has('n')) b.n = Number(slice(r, by.get('n').vs, by.get('n').ve)) || 2;
    if (by.has('reasoning_effort')) b.reasoning_effort = text('reasoning_effort') ?? 'medium';
    return b; };
  if (call.api === 'name') { // These libraries choose the settings themselves
    for (const x of late) { const c = toCurrent({ model: bare(x.id), input: '' }); if (!c) return no(special(x.id)); edits.push({ at: x.t.from, end: x.t.to, text: x.id.replace(bare(x.id), c.body.model) }); changes.push(`\`${x.id}\` is now \`${x.id.replace(bare(x.id), c.body.model)}\`.`); }
    notes.push('The new model reasons at `medium` here, which takes longer. To answer as before, set the effort to `none`.'); return { edits, ids: late.map(x => x.t.from), span: [named.vs, named.ve], model: late[0].id, to: edits[0].text, changes, notes: [...notes, ...rest()] };
  }
  if (call.api === 'agent') { // The name becomes a model with its setting: init_chat_model(name, reasoning_effort="none"), as the library itself would make it
    const made = t => { for (let o = r.owner[t.s]; o >= 0 && o !== call.open; o = r.owner[o]) { if (src[o] !== '(') continue; const fn = /([\w$]+)\s*$/.exec(src.slice(Math.max(0, o - 80), o))?.[1]; if (fn && !/^(getenv|get|if|else|or|return)$/.test(fn) && !new RegExp(`\\b(?:def|class)\\s+${fn}\\b`).test(src)) return true; } return false; };
    if (ids.some(x => made(x.t))) return { why: null }; // the name of a model that is made elsewhere in this file
    if (from.open.length) return no('The agent can also get a model from another place, which this file does not show.');
    const done = late.map(x => ({ x, c: toCurrent({ model: bare(x.id), messages: [], tools: [1] }) })); const bad = done.find(d => !d.c); if (bad) return no(special(bad.x.id));
    if (done.some(d => d.c.body.reasoning_effort !== 'none')) return no(`\`${late[0].id}\` reasons, and its replacement takes tools only in the Responses API.`);
    const top = [...src.matchAll(/^from (?:langchain|langgraph|deepagents)\b/gm)].find(m => !r.kind[m.index]), has = /^[ \t]*from langchain(?:\.chat_models(?:\.base)?)? import [^\n]*\binit_chat_model\b/m.test(src); if (!top && !has) return no('Give the agent `init_chat_model("gpt-6-luna", model_provider="openai", reasoning_effort="none")` in place of the name.');
    for (const { x, c } of done) { const to = x.id.replace(bare(x.id), c.body.model); edits.push({ at: x.t.from, end: x.t.to, text: to }); changes.push(`\`${x.id}\` is now \`${to}\`.`); }
    const q = src[late[0].t.s]; edits.push({ at: named.vs, end: named.vs, text: 'init_chat_model(' }, { at: named.ve, end: named.ve, text: `, reasoning_effort=${q}none${q})` }); if (!has) edits.push({ at: top.index, end: top.index, text: 'from langchain.chat_models import init_chat_model\n' });
    changes.push('The agent gets a model with the reasoning effort `none`. A name alone has no place for it: then langchain-openai before 1.6.3 is refused as soon as the agent has a tool, and newer releases let the model reason first.');
    return { edits, ids: late.map(x => x.t.from), span: [named.vs, named.ve], model: late[0].id, to: edits[0].text, changes, notes: [...notes, ...rest()] };
  }
  if (by.has('reasoning') && !/^\{[^{}]*\}$/.test(slice(r, by.get('reasoning').vs, by.get('reasoning').ve))) return no('The reasoning settings are written elsewhere.');
  if (by.has('reasoning_effort') && text('reasoning_effort') === undefined) return no('The reasoning effort comes from another place.');
  if (by.has('n') && !/^(1|None)$/.test(slice(r, by.get('n').vs, by.get('n').ve))) return no('The new model gives one answer per request and refuses `n`. Ask as often as you need answers.');
  const done = late.map(x => ({ x, was: ask(x.id), r: toCurrent(ask(x.id)) })); const bad = done.find(d => !d.r); if (bad) return no(special(bad.x.id));
  const shape = d => JSON.stringify({ ...d.r.body, model: 0 }); if (new Set(done.map(shape)).size > 1) return no(`The same call is used with \`${late[0].id}\` and \`${late.find(x => shape(done.find(d => d.x === x)) !== shape(done[0])).id}\`. They need different settings.`);
  const { was, r: { body } } = done[0], quick = body.reasoning_effort === 'none' || body.reasoning?.effort === 'none';
  if (lib && !quick && /\b(tools|bind_tools|bindTools|create_agent|createAgent|create_react_agent|AgentExecutor|functions)\b/.test(src)) return no(`\`${late[0].id}\` reasons, and its replacement takes tools only in the Responses API.`);
  for (const d of done) { const to = d.x.id.replace(bare(d.x.id), d.r.body.model); edits.push({ at: d.x.t.from, end: d.x.t.to, text: to }); changes.push(`\`${d.x.id}\` is now \`${to}\`.`); }
  const q = src[late[0].t.s], quote = v => q + v + q, prop = (k, v) => (py && src[call.open] === '(' ? `${k}=${v}` : `${named.q || ''}${k}${named.q || ''}: ${v}`);
  // The effort
  if (call.api === 'responses') {
    if (body.reasoning?.effort) { const p = by.get('reasoning'), k = py ? quote('effort') : 'effort';
      if (!p) insert(prop('reasoning', py ? `{${k}: ${quote(body.reasoning.effort)}}` : `{ ${k}: ${quote(body.reasoning.effort)} }`)); else if (!/effort/.test(slice(r, p.vs, p.ve))) edits.push({ at: p.vs + 1, end: p.vs + 1, text: `${py ? '' : ' '}${k}: ${quote(body.reasoning.effort)},` }); changes.push(`The reasoning effort is \`${body.reasoning.effort}\`.`); }
  } else if (body.reasoning_effort && body.reasoning_effort !== was.reasoning_effort) {
    if (js) { if (by.has('reasoning')) return no('The reasoning settings are already set by hand.'); insert(`reasoning: { effort: ${quote(body.reasoning_effort)} }`); }
    else { const p = by.get('reasoning_effort'); if (p) edits.push({ at: p.vs, end: p.ve, text: quote(body.reasoning_effort) }); else insert(prop('reasoning_effort', quote(body.reasoning_effort))); }
    changes.push(`The reasoning effort is \`${body.reasoning_effort}\`${/^(gpt-[34]|chatgpt)/.test(baseOf(bare(late[0].id))) ? ', because the old model did not reason either' : ''}.`);
  }
  if ('max_completion_tokens' in body && 'max_tokens' in was) { const p = by.get('max_tokens'); if (by.has('max_completion_tokens')) drop(p); else if (p.short) edits.push({ at: p.s, end: p.e, text: `max_completion_tokens: ${p.key}` }); else edits.push({ at: p.ks, end: p.ke, text: 'max_completion_tokens' }); changes.push('`max_tokens` is now `max_completion_tokens`.'); }
  const gone = Object.keys(was).filter(k => !(k in body) && k !== 'max_tokens'); for (const k of gone) drop(by.get(k)); if (gone.length) changes.push(`Gone, because the new model refuses ${gone.length > 1 ? 'them' : 'it'}: ${gone.map(k => `\`${k}\``).join(', ')}.`);
  if (gone.includes('stop') && !blank(by.get('stop'))) notes.push('The new model takes no `stop`. Ask for the end you want in the instructions, or cut the answer in your code.');
  const kw = by.get('model_kwargs') ?? by.get('modelKwargs') ?? by.get('extra_body'); if (kw && /presence_penalty|frequency_penalty|["']stop["']|["']n["']|max_tokens/.test(slice(r, kw.vs, kw.ve))) notes.push(`Look at \`${kw.key}\`: the new model refuses some settings in it.`);
  if (stars.length) notes.push(`\`${stars[0].star.slice(0, 40)}\` can bring more settings. The new model refuses max_tokens, stop, n and the two penalties.`);
  if (call.old) notes.push('This call is written for the openai library before version 1.0.');
  return { edits, ids: late.map(x => x.t.from), span: [named.vs, named.ve], model: late[0].id, to: edits[0].text, changes, notes: [...notes, ...rest()] };

  function rest() { const n = []; if (from?.env) n.push('The name can also come from an environment variable. Change it there too.'); else if (from?.open.length) n.push('The name can also come from another place, which this file does not show.'); return n; }
  function insert(t) { // after the model name: on a line of its own where the arguments have their own lines
    const p = named, startLine = src.lastIndexOf('\n', p.s) + 1, own = /^\s*$/.test(src.slice(startLine, p.s)) && src.lastIndexOf('\n', p.s) > call.open, comma = src[p.after] === ',' && !r.kind[p.after];
    if (!own) return edits.push({ at: p.e, end: p.e, text: `, ${t}` });
    const pad = src.slice(startLine, p.s), nl = src.indexOf('\n', p.after), tail = nl < 0 ? '' : src.slice(p.after + 1, nl), free = comma && nl >= 0 && [...tail].every((c, i) => /\s/.test(c) || r.kind[p.after + 1 + i] === 2);
    if (free) return edits.push({ at: nl - (src[nl - 1] === '\r' ? 1 : 0), end: nl - (src[nl - 1] === '\r' ? 1 : 0), text: `\n${pad}${t},` });
    return edits.push({ at: p.e, end: p.e, text: comma ? `, ${t}` : `,\n${pad}${t}` });
  }
  function drop(p) {
    const startLine = src.lastIndexOf('\n', p.s) + 1, alone = /^\s*$/.test(src.slice(startLine, p.s)), comma = src[p.after] === ',' && !r.kind[p.after]; let e = comma ? p.after + 1 : p.e;
    let k = e; while (k < src.length && (/[ \t\r]/.test(src[k]) || r.kind[k] === 2) && src[k] !== '\n') k++;
    if (alone && src[k] === '\n') return edits.push({ at: startLine, end: k + 1, text: '' });
    if (comma) { while (/[ \t]/.test(src[e])) e++; return edits.push({ at: p.s, end: e, text: '' }); }
    const i = list.indexOf(p), prev = list[i - 1]; edits.push({ at: prev ? prev.e : p.s, end: p.e, text: '' });
  }
}
// Libraries whose settings we do not write ourselves: what we measured, in words. https://just-api.ai/gpt-4o-gpt-4-1-shutdown
const HANDS = [
  [/^(create_agent|create_react_agent|create_deep_agent|SummarizationMiddleware|LLMToolSelectorMiddleware)$/, /langchain|langgraph|deepagents/, 'LangChain: give the agent a model in place of the name, `init_chat_model("gpt-6-luna", model_provider="openai", reasoning_effort="none")`.'],
  [/^(createAgent|createReactAgent|createDeepAgent|summarizationMiddleware)$/, /langchain|langgraph|deepagents/, 'LangChain: give the agent a model in place of the name, `new ChatOpenAI({ model: "gpt-6-luna", reasoning: { effort: "none" } })` from `@langchain/openai`.'],
  [/OpenAI(Chat)?Generator$/, null, 'Haystack: take `gpt-6-luna` and put `"reasoning_effort": "none"` into `generation_kwargs`. `max_tokens` there becomes `max_completion_tokens`.'],
  [/OpenAIChatCompletion$/, null, 'Semantic Kernel: take `gpt-6-luna` and put `extra_body={"reasoning_effort": "none"}` into the settings of the request.'],
  [/OpenAIChatCompletionClient$/, null, 'AutoGen: take `gpt-6-luna` and add `reasoning_effort="none"`, and `model_info` if your release does not know the name.'],
  [/OpenAIChat$/, null, 'Agno: take `gpt-6-luna` and add `reasoning_effort="none"`, or use `OpenAIResponses` without `temperature`.'],
  [/OpenAIServerModel$|OpenAIModel$|LiteLLMModel$/, /smolagents/, 'smolagents: take `gpt-6-luna` and add `reasoning_effort="none", stop=REMOVE_PARAMETER`.'],
  [/OpenAIModel$/, /strands/, 'Strands: take `gpt-6-luna` and put `"reasoning_effort": "none"` into `params`.'],
  [/(^|\.)LLM$/, /crewai/i, 'CrewAI: take `openai/gpt-6-luna` and add `reasoning_effort="none"`. This needs CrewAI 1.15.56 or later.'],
  [/(^|\.)LLM$/, /livekit/, 'LiveKit: take `gpt-6-luna` with livekit-agents 1.9.2 or later.'],
  [/(^|\.)OpenAI$/, /langchain/i, 'LangChain’s `OpenAI` class is made for the old Completions API. Use `ChatOpenAI(model="gpt-6-luna", reasoning_effort="none")`. It returns a message, so read `.content`.'],
];
const bare = id => id.replace(/^openai[:/]/, '');
const special = id => /instruct|babbage|davinci/.test(id) ? 'This model belongs to the old Completions API, so the call needs another form.' : /search|deep-research|computer/.test(id) ? `\`${id}\` does a special job. Choose its replacement by hand.` : `There is no rule for \`${id}\` here.`;

// The whole text of a file. lang: 'py' or 'js'. Gives back the new text, what was changed and what is left.
const AWAY = 'This file sends requests to another address or to Azure, which has its own names and dates.';
export function changeText(src, lang) {
  const py = lang === 'py', r = read(src, py), done = [], left = [], edits = new Map(), at = i => lineOf(src, i);
  if (!/gpt-|["'`]o[134]|ChatOpenAI/.test(src)) return { text: src, done, left };
  const seen = re => [...src.matchAll(re)].some(m => r.kind[m.index] !== 2);
  let elsewhere = seen(AZURE) || (py && seen(SET)); const clients = py ? /(?<![\w])(?:Async)?OpenAI\s*\(/g : /\bnew\s+(?:OpenAI|Configuration)\s*\(|\bcreateOpenAI\s*\(/g;
  for (const m of src.matchAll(clients)) { let o = m.index + m[0].length - 1; if (r.kind[m.index]) continue; if (!py) { o += 1 + /^\s*/.exec(src.slice(o + 1))[0].length; if (src[o] !== '{') continue; } if (r.pair.has(o) && goesTo(r, o)) elsewhere = true; }
  const touched = new Set(), tried = new Map();
  const direct = /api\.openai\.com|chat\s*\.\s*completions|ChatCompletion|\.responses\s*\./.test(src), other = /https?:\/\/(?!api\.openai\.com)[^"'`\s]*\/(?:chat\/completions|responses)/.test(src);
  const all = elsewhere ? [] : calls(r).map(c => [c, (!c.body && r.pair.has(c.open) && goesTo(r, c.open)) || (c.body && (!direct || other)) ? { why: c.body ? 'This file does not show where the request goes. Only OpenAI’s own address ends these names on these days.' : `The call goes to \`${goesTo(r, c.open)}\`, which has its own names and dates.` } : plan(r, c)]);
  // A name is changed for all its calls or for none: a new name with the old settings would stop a call that works today.
  for (let again = true; again;) { again = false; const held = new Map(); for (const [c, p] of all) if (!p.edits) for (const i of p.ids ?? []) held.set(i, at(c.at));
    for (const x of all) if (x[1].edits) { const i = x[1].ids?.find(k => held.has(k)); if (i !== undefined) { x[1] = { why: `The call in line ${held.get(i)} uses the same name and has to be changed by hand first.`, ids: x[1].ids }; again = true; } } }
  const ok = i => /just-api: ok/.test(src.slice(src.lastIndexOf('\n', i) + 1, (src.indexOf('\n', i) + 1 || src.length + 1) - 1)); // the line says that it is meant so
  for (const [c, p] of all) {
    if (ok(c.at) || p.ids?.some(ok)) { for (const i of p.ids ?? []) touched.add(i); continue; }
    if (!p.edits) { if (p.why) tried.set(c.at, { line: at(c.at), why: p.why, soft: p.soft, end: r.pair.get(c.open) ?? c.open }); continue; }
    for (const e of p.edits) { edits.set(`${e.at}-${e.end}-${e.text}`, e); touched.add(e.at); }
    done.push({ line: at(c.at), model: p.model, to: p.to, changes: p.changes, notes: p.notes, ids: p.ids ?? [] });
  }
  // The same name in calls that we do not know: say where.
  const spans = all.filter(([, p]) => p.edits && p.span).map(([, p]) => p.span), told = new Set();
  for (const d of done) { for (const i of d.ids) { const name = /(?:^|[\s;.])([A-Za-z_$][\w$]*)\s*(?::[^=\n]{1,40})?=\s*(?:(?:os\.)?(?:getenv|environ\.get)\s*\([^()\n]*|process\.env\.\w+\s*(?:\?\?|\|\|)\s*)?["'`]$/.exec(src.slice(Math.max(0, i - 160), i))?.[1]; if (!name || told.has(name)) continue; told.add(name);
    if (r.owner[i - 1] >= 0 && py && /\bdef\s+\w+\s*$/.test(src.slice(Math.max(0, r.owner[i - 1] - 80), r.owner[i - 1]))) continue; // a parameter: its calls were followed
    const uses = []; for (const m of src.matchAll(new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])(?!\\s*=(?!=))`, 'g'))) { const o = r.owner[m.index]; if (r.kind[m.index] || o < 0 || !'({'.includes(src[o]) || spans.some(([a, b]) => m.index >= a && m.index < b)) continue;
      const fn = src[o] === '(' ? /([\w$]+)\s*$/.exec(src.slice(Math.max(0, o - 60), o))?.[1] : /\bmodel["']?\s*:\s*$/.test(src.slice(Math.max(0, m.index - 20), m.index)) ? '{' : null; if (!fn || /^(print|len|str|repr|log|info|debug|warning|error|success|warn|if|while|for|def|function|return|encoding_for_model|getenv|get)$/.test(fn) || new RegExp(`\\b(?:def|function)\\s+${fn}\\b`).test(src)) continue; uses.push(at(m.index)); }
    if (uses.length) d.notes.push(`\`${name}\` is also used in line ${[...new Set(uses)].slice(0, 6).join(', ')}, by a call that we do not know. Check its settings.`); } delete d.ids; }
  // Every other place that names a model that ends.
  for (const t of r.texts) { const id = src.slice(t.from, t.to); if (t.open || !ID.test(id) || touched.has(t.from) || ok(t.s)) continue; const s = openaiStatus(bare(id)); if (s.state !== 'off' && s.state !== 'soon') continue;
    const near = [...tried.entries()].find(([a, x]) => a <= t.s && x.end >= t.s), o = r.owner[t.s], head = o >= 0 ? src.slice(Math.max(0, o - 60), o) : '', line = at(t.s);
    const fn = (o >= 0 && src[o] === '{' ? /([\w$.]+)\s*\(\s*$/ : /([\w$.]+)\s*$/).exec(head)?.[1] ?? '', hint = o >= 0 && (src[o] === '(' || (!py && src[o] === '{')) ? HANDS.find(([re, need]) => re.test(fn) && (!need || need.test(src)))?.[1 + 1] : undefined;
    const why = elsewhere ? AWAY : near ? near[1].why : hint ? hint : /encoding_for_model\s*$/.test(head) ? 'tiktoken counts the words with this name. It sends no request.' : /[=!]=\s*$|\bin\s*$|startswith\s*\($|includes\s*\($/.test(src.slice(Math.max(0, t.s - 14), t.s)) || /^\s*[=!]=/.test(src.slice(t.e, t.e + 5)) || /(startswith|startsWith|includes)\s*$/.test(head) ? 'A comparison with the model’s name. See what happens there with the new name.' : o >= 0 && src[o] === '[' ? 'A list of names.' : 'No call that we can read uses this name in this file.';
    left.push({ line, model: id, why }); }
  for (const x of tried.values()) if (!left.some(l => l.why === x.why && Math.abs(l.line - x.line) < 40) && !x.soft) left.push({ line: x.line, why: x.why });
  let text = src; for (const e of [...edits.values()].sort((a, b) => b.at - a.at || b.end - a.end)) text = text.slice(0, e.at) + e.text + text.slice(e.end);
  return { text, done, left: left.sort((a, b) => a.line - b.line) };
}

// ---------- notebooks: only the lines that change are written again ----------
function places(raw) { // JSON with the place of every value
  let i = 0; const ws = () => { while (/\s/.test(raw[i])) i++; };
  const text = () => { const s = i++; while (raw[i] !== '"') { if (i >= raw.length) throw new Error('end'); i += raw[i] === '\\' ? 2 : 1; } i++; return { s, e: i }; };
  const value = () => { ws(); const s = i;
    if (raw[i] === '"') { const t = text(); return { ...t, text: true }; }
    if (raw[i] === '{') { const o = new Map(); i++; ws(); while (raw[i] !== '}') { ws(); const k = text(); ws(); i++; o.set(JSON.parse(raw.slice(k.s, k.e)), value()); ws(); if (raw[i] === ',') { i++; ws(); } else if (raw[i] !== '}') throw new Error('object'); } i++; return { s, e: i, map: o }; }
    if (raw[i] === '[') { const a = []; i++; ws(); while (raw[i] !== ']') { a.push(value()); ws(); if (raw[i] === ',') i++; else if (raw[i] !== ']') throw new Error('list'); ws(); } i++; return { s, e: i, list: a }; }
    const m = /^[^\s,\]}]+/.exec(raw.slice(i, i + 40)); if (!m) throw new Error('value'); i += m[0].length; return { s, e: i }; };
  return value();
}
export function changeNotebook(raw) {
  let doc; try { JSON.parse(raw); doc = places(raw); } catch { return { text: raw, done: [], left: [], broken: true }; }
  const list = doc.map?.get('cells')?.list ?? [], code = list.filter(c => raw.slice(c.map?.get('cell_type')?.s, c.map?.get('cell_type')?.e) === '"code"' && (c.map.get('source')?.text || c.map.get('source')?.list)), cells = code.map(c => c.map.get('source')), nth = code.map(c => list.indexOf(c) + 1);
  const lines = cells.map(c => (c.text ? [c] : c.list).map(t => ({ raw: raw.slice(t.s, t.e), text: JSON.parse(raw.slice(t.s, t.e)) }))), ascii = !/[^\x00-\x7f]/.test(raw);
  // All cells are one program. Lines for the notebook itself (%, !) are no Python, so they are hidden from the reader: same length, no quotes.
  const own = lines.map(c => c.map(l => l.text).join('')), hide = s => s.replace(/^[ \t]*[%!].*$/gm, l => '#'.padEnd(l.length, '.')), SEP = '\n', all = own.map(hide).join(SEP); const r = changeText(all, 'py'); if (!r.done.length) return { ...r, text: raw, left: where(r.left) };
  // Cut the new text at the same borders: a border is a line that no edit touches, so mark it before and find it after.
  const sign = '\n#\u0001\n', marked = changeText(own.map(hide).join(sign), 'py'), news = marked.text.split(sign); if (news.length !== own.length) return { text: raw, done: [], left: where(r.left) };
  let out = raw; for (let k = cells.length - 1; k >= 0; k--) { if (news[k] === hide(own[k])) continue;
    const hidden = [...own[k].matchAll(/^[ \t]*[%!].*$/gm)].map(m => m[0]); let h = 0; const next = news[k].replace(/^#\.*$/gm, l => (hidden[h]?.length === l.length ? hidden[h++] : l));
    const enc = s => { const old = lines[k].find(l => l.text === s); if (old) return old.raw; const j = JSON.stringify(s); return ascii ? j.replace(/[^\x00-\x7f]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) : j; };
    const c = cells[k]; if (c.text) { out = out.slice(0, c.s) + enc(next) + out.slice(c.e); continue; }
    const pieces = next.match(/[^\n]*\n|[^\n]+$/g) ?? [], lead = raw.slice(c.s + 1, c.list[0].s), gap = c.list.length > 1 ? raw.slice(c.list[0].e, c.list[1].s) : ',' + lead, tail = raw.slice(c.list.at(-1).e, c.e);
    out = out.slice(0, c.s) + '[' + lead + pieces.map(enc).join(gap) + tail + out.slice(c.e); }
  return { text: out, done: where(r.done), left: where(r.left) };
  function where(l) { // line 40 of all cells is line 3 of cell 5
    const starts = []; let n = 1; for (const s of own) { starts.push(n); n += s.split('\n').length; } return l.map(x => { let k = starts.findLastIndex(s => s <= x.line); if (k < 0) k = 0; return { ...x, cell: nth[k] ?? 0, line: x.line - starts[k] + 1 }; }); }
}
// For pasted text without a file name
export const guessKind = t => (/^\s*\{[\s\S]*"cells"\s*:/.test(t) ? 'ipynb' : /^\s*(def |class \w+.*:\s*$|from [\w.]+ import|import \w+(\.\w+)*( as \w+)?\s*$|elif )/m.test(t) || !/\b(const|let|var|function|await)\b|=>|^\s*import .* from |\w+\s*:\s*['"`]gpt-|new \w+\(/m.test(t) ? 'py' : 'js');
export const kindOf = file => (/\.py$/i.test(file) ? 'py' : /\.(m|c)?[jt]sx?$/i.test(file) ? 'js' : /\.ipynb$/i.test(file) ? 'ipynb' : null);
export const changeCode = (text, kind) => (kind === 'ipynb' ? changeNotebook(text) : changeText(text, kind));
