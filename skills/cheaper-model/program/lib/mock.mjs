// `just-api mock`: a stand-in for the Messages API on this machine. It refuses what Opus 5.6, Sonnet 5.6 and Haiku 5.5 refuse, and answers everything else
// with made-up text. No request leaves the machine. The rules are from Anthropic's documentation, read on 27 December 2026:
// https://platform.claude.com/docs/en/models/opus-5-6/migration-guide (and sonnet-5-6, haiku-5-5)
// https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration and …/reference/blocks
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { faults } from './fix.js';
import { historyFaults } from './history.js';
import { convertRequest, ENDS, nameOf, samplingFaults, TARGETS } from './move.js';
import { textBefore } from './prefix.js';
import { outputFaults, overLimit } from './structured.js';

const text = t => t.replace(/\[([^\]]+)\]\((https:[^)]+)\)/g, '$1 ($2)').replace(/`/g, ''), s = n => (n === 1 ? '' : 's');
const isObject = x => x && typeof x === 'object' && !Array.isArray(x), hash = x => createHash('sha256').update(x).digest('hex').slice(0, 32);
const list = c => (typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c.filter(isObject) : []);
const isThinking = b => /thinking$/.test(b.type || ''), called = c => c.some(b => /tool_use$/.test(b.type || ''));
const own = t => !t.type || t.type === 'custom';

// Thinking blocks of ours that no longer fit what comes before them. The signature says which model wrote a block and after which conversation. Real ones cannot be checked here.
const unfit = b => (Array.isArray(b.messages) ? b.messages : []).flatMap((m, i) => (m?.role === 'assistant' ? list(m.content) : []).filter(isThinking).filter(x => { const [mark, wrote, after] = String(x.signature || '').split('.'); return mark === 'mock' && wrote === nameOf(b.model) && after !== hash(textBefore(b, i)); }).map(() => i));
const drops = b => b.thinking?.block_binding?.prefix_mismatch_behavior === 'drop_block';

// Tools that no Claude model takes. The messages are the ones people report, see https://just-api.ai/claude-tool-schema-errors
const UNFIT = /input_schema|\.custom\.name|Tool names must be unique/;
function badTools(tools) {
  const out = [], names = tools.filter(isObject).map(t => t.name);
  tools.forEach((t, i) => {
    if (!isObject(t) || !own(t)) return;
    const at = `tools.${i}.custom`, x = t.input_schema, keys = isObject(x?.properties) ? Object.keys(x.properties) : [];
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(t.name || '')) out.push(`${at}.name: String should match pattern '^[a-zA-Z0-9_-]{1,128}$'`);
    if (!isObject(x)) return out.push(`${at}.input_schema: Field required`);
    if (['oneOf', 'allOf', 'anyOf'].some(k => k in x)) out.push(`${at}.input_schema: input_schema does not support oneOf, allOf, or anyOf at the top level`);
    if (keys.some(k => !/^[a-zA-Z0-9_.-]{1,64}$/.test(k))) out.push(`${at}.input_schema.properties: Property keys should match pattern '^[a-zA-Z0-9_.-]{1,64}$'`);
    if (faults(x).length) out.push(`${at}.input_schema: JSON schema is invalid. It must match JSON Schema draft 2020-12`);
  });
  if (new Set(names).size < names.length) out.push('tools: Tool names must be unique.');
  return out;
}

// Schemas of strict tools and JSON outputs, see https://just-api.ai/claude-structured-output-errors
const NARROW = /output_config\.format\.|output_format\.schema|\(at .*\)$|^Too many strict|^Schemas contains/;
function schemas(b) {
  const out = [], notes = [], sum = { tools: 0, optional: 0, unions: 0 }; let later = true;
  const look = (at, schema) => {
    const r = outputFaults(schema, { model: b.model }), place = x => (x.at === 'the schema' ? '' : ` (at ${x.at})`); later = r.later; sum.optional += r.optional; sum.unions += r.unions;
    r.refused.slice(0, 4).forEach(x => out.push(`${at}: ${x.message}${place(x)}`)); if (r.refused.length > 4) out.push(`${at}: and ${r.refused.length - 4} more (at other places)`);
    for (const x of r.notes) if (/refers to itself|only return \{\}/.test(x.text)) notes.push(`${at}${x.at === 'the schema' ? '' : `.${x.at}`}: ${x.text} https://just-api.ai/claude-structured-output-errors`);
  };
  (Array.isArray(b.tools) ? b.tools : []).forEach((t, i) => { if (t?.strict && own(t) && isObject(t.input_schema)) { sum.tools++; look(`tools.${i}.custom`, t.input_schema); } });
  for (const [name, f] of [['output_config.format', b.output_config?.format], ['output_format', b.output_format]]) if (isObject(f)) {
    for (const k of Object.keys(f)) if (!['type', 'schema'].includes(k)) out.push(`${name}.${k}: Extra inputs are not permitted`);
    if (f.schema !== undefined) look(`${name}.schema`, f.schema);
  }
  return { refused: [...out, ...(later ? [] : overLimit(sum))], notes };
}

// What the model in the request answers with a 400 or a 404. Each entry: { status, message }, in the words of the API where the documentation gives them.
export function refusals(b, { version = '2023-06-01', beta = '' } = {}) {
  const out = [], no = (message, status = 400) => out.push({ status, message }), name = nameOf(b.model), id = `claude-${name}`, haiku = id === 'claude-haiku-5-5';
  if (!Array.isArray(b.messages) || !b.messages.length) no('messages: Field required');
  if (!(b.max_tokens > 0)) no('max_tokens: Field required');
  if (ENDS[name] && Date.parse(ENDS[name]) < Date.now()) no(`model: ${b.model}`, 404);
  for (const m of badTools(Array.isArray(b.tools) ? b.tools : [])) no(m);
  for (const m of schemas(b).refused) no(m);
  for (const m of samplingFaults(b, version)) no(m);
  if (b.messages?.length) for (const f of historyFaults(b.messages, { model: b.model })) if (!['end', 'system'].includes(f.code)) no(f.message);
  if (!TARGETS[id]) return out;
  const kind = b.thinking?.type, effort = b.output_config?.effort;
  if (kind === 'enabled') no('thinking.type: "enabled" is not supported for this model. Use "adaptive".');
  if (kind === 'between_tools' || (kind === 'disabled' && (!haiku || ['xhigh', 'max'].includes(effort)))) no(`thinking.type: "${kind}" is not supported for this model${haiku && kind === 'disabled' ? ` at effort ${effort}` : ''}.`);
  if (!haiku && ['any', 'tool'].includes(b.tool_choice?.type)) no('tool_choice: type "tool" and "any" are not supported for this model.');
  const messages = Array.isArray(b.messages) ? b.messages : [], last = messages.at(-1);
  if (last?.role === 'assistant' && !called(list(last.content)) && !isThinking(list(last.content).at(-1) || {})) no('This model does not support assistant message prefill. The conversation must end with a user message.');
  if (b.output_format && !/structured-outputs-2025-11-13/.test(beta)) no('output_format: Extra inputs are not permitted');
  messages.forEach((m, i) => list(m?.content).filter(isThinking).forEach(x => {
    if (m.role !== 'assistant') return no(`messages.${i}: a thinking block belongs in an assistant message.`);
    if (x.cache_control) no(`messages.${i}: a thinking block cannot have cache_control.`);
  }));
  if (!drops(b)) for (const i of unfit(b).slice(0, 1)) no(`messages.${i}: The block is bound to a different conversation.`);
  return out;
}
// Accepted, and still worth a look.
export function remarks(b) {
  const out = [], messages = Array.isArray(b.messages) ? b.messages : [], from = messages.findLastIndex(m => m?.role === 'user' && !list(m.content).some(x => x.type === 'tool_result'));
  if (/^(opus|sonnet)-5-[56]$|^haiku-5-5$/.test(nameOf(b.model) || '') && b.thinking?.type !== 'disabled') {
    if (messages.slice(from + 1).some(m => m?.role === 'assistant' && called(list(m.content)) && !list(m.content).some(isThinking))) out.push('A tool call goes back without its thinking block. The model carries on without the reasoning behind the call. Anthropic asks for every thinking block of the turn: https://platform.claude.com/docs/en/build-with-claude/thinking/reference/blocks');
    const gone = drops(b) ? unfit(b).length : 0; if (gone) out.push(`The system prompt, a tool or an earlier message is not what it was before. The request sets drop_block, so there is no error, but Claude loses the reasoning of ${gone} earlier answer${s(gone)}. To see what changed, use --log and just-api compare.`);
    if (b.max_tokens > 0 && b.max_tokens < (b.tools?.length ? 16000 : 2000)) out.push(`max_tokens is ${b.max_tokens.toLocaleString('en')}. Thinking counts towards it, so an answer can be cut off or empty: https://just-api.ai/claude-empty-response. You pay only for what the model writes.`);
  }
  out.push(...schemas(b).notes);
  if (b.output_format) out.push('output_format is the old name. Use output_config.format, then the beta header can go too.');
  return out;
}

const deref = (x, root) => (typeof x?.$ref === 'string' ? x.$ref.split('/').slice(1).reduce((a, k) => a?.[k], root) : x);
export function sample(schema, root = schema, depth = 0) { // A small value that fits the schema
  const x = deref(schema, root); if (!isObject(x) || depth > 8) return null;
  if ('const' in x) return x.const; if (Array.isArray(x.enum)) return x.enum[0]; if ('default' in x) return x.default;
  const any = x.anyOf || x.oneOf; if (any) return sample(any.find(y => deref(y, root)?.type !== 'null') || any[0], root, depth + 1);
  if (x.allOf) return Object.assign({}, ...x.allOf.map(y => sample(y, root, depth + 1)));
  const type = Array.isArray(x.type) ? x.type.find(y => y !== 'null') : x.type;
  if (type === 'object' || x.properties) return Object.fromEntries(Object.entries(x.properties || {}).filter(([k]) => !x.required || x.required.includes(k)).map(([k, y]) => [k, sample(y, root, depth + 1)]));
  if (type === 'array') return x.minItems === 0 || !x.items ? [] : [sample(x.items, root, depth + 1)];
  if (type === 'integer' || type === 'number') return x.minimum ?? 1;
  if (type === 'boolean') return true;
  return { date: '2027-01-04', 'date-time': '2027-01-04T09:00:00Z', email: 'someone@example.com', uri: 'https://example.com' }[x.format] || 'example'.padEnd(x.minLength || 0, '.');
}
function answer(b, call) {
  const format = b.output_config?.format || b.output_format, tools = (Array.isArray(b.tools) ? b.tools : []).filter(own);
  const from = b.messages.findLastIndex(m => m?.role === 'user' && !list(m.content).some(x => x.type === 'tool_result')), done = new Set(b.messages.slice(from + 1).flatMap(m => list(m?.content)).filter(x => x.type === 'tool_use').map(x => x.name));
  const next = tools.find(t => call.includes(t.name) && !done.has(t.name)); // A tool runs only when it was named with --call, once per turn.
  if (next) return [{ type: 'tool_use', id: `toolu_${hash(JSON.stringify([next.name, b.messages])).slice(0, 24)}`, name: next.name, input: sample(next.input_schema) || {} }];
  return [{ type: 'text', text: format?.schema ? JSON.stringify(sample(format.schema)) : 'This is a made-up answer from just-api mock.' }];
}

// Answers that end early (--stop). What each one holds is from https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback/reference/responses and
// https://platform.claude.com/docs/en/build-with-claude/structured-outputs/troubleshooting, read on 27 December 2026.
export const STOPS = ['refusal', 'max_tokens', 'schema_enforcement_failed', 'model_context_window_exceeded'];
const strict = (b, name) => (Array.isArray(b.tools) ? b.tools : []).some(t => t?.strict && (!name || t.name === name));
function cutShort(b, content, stop) {
  const tool = content.find(x => x.type === 'tool_use'), text = content.find(x => x.type === 'text'), rest = content.filter(isThinking);
  if (stop === 'schema_enforcement_failed') { // Only the 5.6 models and later give this one, and only with a schema to miss
    if (!/^(opus|sonnet)-5-6$/.test(nameOf(b.model) || '') || !(tool ? strict(b, tool.name) : b.output_config?.format || b.output_format)) return null;
    return tool ? content : [...rest, { ...text, text: text.text.slice(0, text.text.length / 2) }];
  }
  if (stop === 'refusal') return tool ? content : []; // It can come after a complete call, or before any output
  if (!tool) return [...rest, { ...text, text: text.text.slice(0, text.text.length / 2) }];
  return strict(b, tool.name) ? rest : [...rest, { ...tool, input: Object.fromEntries(Object.entries(tool.input).slice(0, -1)) }]; // A strict call that was cut off is left out
}

// onRequest gets { n, body, refused, remarks, stopped, ran } for each request. ran: results that came back for calls of an answer that had ended early.
export function mockServer({ to, call = [], stop, onRequest = () => {} } = {}) {
  let n = 0; const early = new Map();
  return createServer((req, res) => {
    let raw = ''; res.setHeader('connection', 'close');
    req.on('data', d => (raw += d)).on('end', () => {
      const send = (code, x) => { res.writeHead(code, { 'content-type': 'application/json', 'request-id': 'req_mock' }); res.end(JSON.stringify(x)); };
      const error = (code, message) => send(code, { type: 'error', error: { type: code === 404 ? 'not_found_error' : 'invalid_request_error', message }, request_id: 'req_mock' });
      const path = req.url.split('?')[0]; let b;
      if (req.method !== 'POST' || !/\/messages(\/count_tokens)?$/.test(path)) return error(404, `just-api mock only answers POST /v1/messages, not ${req.method} ${path}`);
      try { b = JSON.parse(raw); if (!isObject(b)) throw 0; } catch { return error(400, 'The request body is not valid JSON.'); }
      if (/count_tokens$/.test(path)) return send(200, { input_tokens: Math.ceil(raw.length / 4) });
      const body = to ? { ...b, model: to } : b, refused = refusals(body, { version: req.headers['anthropic-version'], beta: `${req.headers['anthropic-beta'] || ''}` });
      const ran = (Array.isArray(body.messages) ? body.messages : []).flatMap(m => list(m?.content)).filter(x => x.type === 'tool_result' && early.has(x.tool_use_id)).map(x => ({ name: early.get(x.tool_use_id), result: list(x.content).map(y => y.text || '').join(' ') }));
      n++; const tell = stopped => onRequest({ n, asked: b.model, body, refused, remarks: remarks(body), stopped, ran });
      if (refused.length) { tell(false); return error(refused[0].status, refused[0].message); }
      const thinks = body.thinking?.type !== 'disabled' && TARGETS['claude-' + nameOf(body.model)], summary = body.thinking?.display === 'summarized' ? 'A made-up summary.' : '';
      let content = [...(thinks ? [{ type: 'thinking', thinking: summary, signature: `mock.${nameOf(body.model)}.${hash(textBefore(body, body.messages.length))}` }] : []), ...answer(body, call)];
      const cut = stop && !(call.length && !called(content)) ? cutShort(body, content, stop) : null; if (cut) { content = cut; for (const x of cut) if (x.type === 'tool_use') early.set(x.id, x.name); }
      tell(!!cut);
      const stop_reason = cut ? stop : called(content) ? 'tool_use' : 'end_turn', stop_details = cut && stop === 'refusal' ? { type: 'refusal', category: null, explanation: 'A made-up refusal from just-api mock.' } : null, usage = { input_tokens: Math.ceil(raw.length / 4), output_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
      const message = { id: `msg_mock_${n}`, type: 'message', role: 'assistant', model: b.model, content, stop_reason, stop_sequence: null, stop_details, usage };
      if (!b.stream) return send(200, message);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const event = (type, x) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...x })}\n\n`);
      event('message_start', { message: { ...message, content: [], stop_reason: null, stop_details: null } });
      content.forEach((c, index) => {
        event('content_block_start', { index, content_block: c.type === 'thinking' ? { type: 'thinking', thinking: '', signature: '' } : c.type === 'text' ? { type: 'text', text: '' } : { ...c, input: {} } });
        for (const delta of c.type === 'thinking' ? [...(c.thinking ? [{ type: 'thinking_delta', thinking: c.thinking }] : []), { type: 'signature_delta', signature: c.signature }] : c.type === 'text' ? [{ type: 'text_delta', text: c.text }] : [{ type: 'input_json_delta', partial_json: JSON.stringify(c.input) }]) event('content_block_delta', { index, delta });
        event('content_block_stop', { index });
      });
      event('message_delta', { delta: { stop_reason, stop_sequence: null, stop_details }, usage: { output_tokens: 50 } }); event('message_stop', {}); res.end();
    });
  });
}

// The advice of the converter for a request that was refused.
function advice(body) { try { const r = convertRequest(body, TARGETS['claude-' + nameOf(body.model)] ? 'claude-' + nameOf(body.model) : undefined); return [...r.changes, ...r.todo].map(text); } catch { return []; } }

export function mock({ argv, flag, fail, log = console.log }) {
  const cut = argv.indexOf('--'), command = cut < 0 ? [] : argv.slice(cut + 1), options = cut < 0 ? argv : argv.slice(0, cut);
  const value = name => (options.includes('--' + name) ? flag(name) : undefined), all = name => options.flatMap((a, i) => (a === '--' + name && options[i + 1] ? options[i + 1].split(',') : []));
  const to = value('to'), stop = value('stop'), port = +(value('port') ?? (command.length ? 0 : 8787)), file = value('log');
  if (to && !TARGETS[to]) return fail(`--to can be ${Object.keys(TARGETS).join(', ')}.`);
  if (options.includes('--stop') && !STOPS.includes(stop)) return fail(`--stop can be ${STOPS.join(', ')}.`);
  if (!Number.isInteger(port) || port < 0 || port > 65535) return fail('--port takes a number, such as 8787.');
  if (file) try { writeFileSync(file, ''); } catch { return fail(`Cannot write ${file}.`); }
  const seen = { all: 0, refused: 0, remarks: 0, stopped: 0, ran: 0 }, told = new Set(), unknown = new Set(), say = command.length ? m => console.error(m) : log;
  const once = m => { if (told.has(m)) return false; told.add(m); return true; };
  const onRequest = r => {
    seen.all++; if (file) appendFileSync(file, JSON.stringify(r.body) + '\n');
    if (r.refused.length) seen.refused++; else if (r.remarks.length) seen.remarks++;
    const model = nameOf(r.body.model) ? 'claude-' + nameOf(r.body.model) : `${r.body.model}`; if (!TARGETS[model] && !r.refused.length) unknown.add(model);
    if (!command.length || r.refused.length) say(`${r.n}  ${model}  ${r.refused.length ? `${r.refused[0].status} ${r.refused.map(x => x.message).join(' · ')}` : 'accepted'}`);
    if (r.refused.length) {
      const fresh = advice(r.body).filter(once); if (fresh.length) say(`     What has to change:\n${fresh.map(a => `     - ${a}`).join('\n')}`);
      const bound = 'The system prompt, a tool or an earlier message is not what it was before. To see which: run this again with --log requests.jsonl, then just-api compare requests.jsonl. If a library cuts old messages: https://just-api.ai/claude-agent-long-conversations';
      const unfitTools = 'A tool in this request has a form that the Claude API refuses. Which one, why and how to repair it: https://just-api.ai/claude-tool-schema-errors. What your agent library does with such a tool: https://just-api.ai/mcp-tools-agent-libraries';
      const narrow = 'Structured outputs take only a part of JSON Schema. The rule behind each message, and your schema put right: https://just-api.ai/claude-structured-output-errors, or here: just-api schema schema.json';
      const broken = 'The conversation itself is broken, so every later request fails too. What each message means, and the conversation put right: https://just-api.ai/claude-tool-use-without-tool-result, or here: just-api history conversation.json';
      const random = 'Which models take which of these settings, what to change in your library, and how to get steady answers without them: https://just-api.ai/claude-temperature-deprecated';
      if (r.refused.some(x => /^messages[.:]/.test(x.message) && /tool_use|tool_result|content/.test(x.message) && !/different conversation/.test(x.message)) && once(broken)) say(`     ${broken}`);
      if (r.refused.some(x => /^`?(temperature|top_[pk])\b/.test(x.message)) && once(random)) say(`     ${random}`);
      if (r.refused.some(x => NARROW.test(x.message)) && once(narrow)) say(`     ${narrow}`);
      if (r.refused.some(x => UNFIT.test(x.message)) && once(unfitTools)) say(`     ${unfitTools}`);
      if (r.refused.some(x => /different conversation/.test(x.message)) && once(bound)) say(`     ${bound}`);
    }
    for (const a of r.remarks) if (once(a)) say(`     Request ${r.n}: ${a}`);
    if (r.stopped) seen.stopped++;
    for (const x of r.ran) if (once(`${x.name} ${x.result}`)) { seen.ran++; say(`     Request ${r.n} brings a result for ${x.name}, but the answer with that call had ended with ${stop}. Such a call should not run. Result: ${JSON.stringify(x.result.slice(0, 120))}`); }
  };
  const end = () => {
    say(`\n${seen.all} request${s(seen.all)}: ${seen.refused} refused${seen.remarks ? `, ${seen.remarks} accepted with a remark` : ''}.${file && seen.all ? ` Saved in ${file}. For the prompt cache: just-api compare ${file}` : ''}`);
    if (stop && seen.all) say(seen.stopped ? `${seen.stopped} answer${s(seen.stopped)} ended with ${stop}. ${seen.ran ? 'Your program used a tool call from such an answer: https://just-api.ai/claude-stop-reason-agent-libraries' : all('call').length ? `No result came back for a call in ${seen.stopped > 1 ? 'them' : 'it'}. Look in your own log whether ${all('call').join(' or ')} ran all the same: a program can run it and stop there.` : `Look at what your program made of ${seen.stopped > 1 ? 'them' : 'it'}.`}` : stop === 'schema_enforcement_failed' ? 'No answer ended with schema_enforcement_failed. Only Opus 5.6 and Sonnet 5.6 give it, and only for a request with structured outputs or a strict tool.' : `No answer ended with ${stop}.`);
    if (!seen.all) say('Nothing arrived. If your code sets its own address for Claude, set it to this one there.');
    if (unknown.size) say(`Not checked, because we only know the rules of Opus 5.6, Sonnet 5.6 and Haiku 5.5: ${[...unknown].join(', ')}. Add --to claude-opus-5-6 to test every request as if it went to Opus 5.6.`);
    say('This is a stand-in with the rules from Anthropic’s documentation, not the real API: https://just-api.ai/claude-5-6-agent-libraries');
  };
  const server = mockServer({ to, stop, call: all('call'), onRequest });
  server.on('error', e => fail(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Choose another one with --port.` : e.message));
  server.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${server.address().port}`;
    if (!command.length) { log(`A stand-in for the Claude API listens on ${url}. Point your code at it:\n\n  ANTHROPIC_BASE_URL=${url} ANTHROPIC_API_KEY=mock\n\nCtrl+C ends it.\n`); process.on('SIGINT', () => { end(); process.exit(seen.refused || seen.ran ? 1 : 0); }); return; }
    // A made-up key, so that nothing is spent if the program calls the real API after all.
    const env = { ...process.env, ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: 'mock' }; delete env.ANTHROPIC_AUTH_TOKEN;
    const child = spawn(command[0], command.slice(1), { stdio: 'inherit', env });
    child.on('error', e => fail(`Cannot start ${command[0]}: ${e.message}`));
    child.on('exit', code => { end(); server.close(); process.exit(code || (seen.refused || seen.ran ? 1 : 0)); });
  });
}
