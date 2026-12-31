// `just-api test`: does the agent still do the right thing after a change of its model, its instructions, its tools or its code?
// The first result you accept is kept in a file. Later versions are compared with it, and with fresh runs of the accepted version when one goes wrong.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { createCopy, operations } from './api.mjs';
import { refusals } from './refuse.js';
import { isOpenAI, lifeOf } from './openai.mjs';
import { nameOf, statusOf } from './status.js';

// ---------- numbers ----------

const F = [0];
for (let i = 1; i < 2000; i++) F[i] = F[i - 1] + Math.log(i);
const choose = (n, k) => (k < 0 || k > n ? 0 : Math.exp(F[n] - F[k] - F[n - k]));
// How often chance alone gives the new version this few right runs, when both versions are equally good (Fisher's exact test, one side).
export function chance(now, before) {
  const all = now.right + before.right, n = now.runs + before.runs;
  let p = 0;
  for (let x = 0; x <= now.right; x++) p += choose(now.runs, x) * choose(before.runs, all - x) / choose(n, all);
  return Math.min(1, p);
}
const SURE = 0.05, OPEN = 0.2;

// ---------- what changed ----------

const short = (s, n = 100) => { const x = String(s).trim().replace(/\s+/g, ' '); return x.length > n ? x.slice(0, n - 1) + '…' : x; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The changed places between two texts, line by line: [{ at, old: [lines], new: [lines] }], "at" is the first line in the new text.
export function hunks(before, after) {
  const a = before.split('\n'), b = after.split('\n'), out = [];
  let s = 0, e = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  while (e < a.length - s && e < b.length - s && a.at(-1 - e) === b.at(-1 - e)) e++;
  const x = a.slice(s, a.length - e), y = b.slice(s, b.length - e);
  if (!x.length && !y.length) return [];
  if (x.length * y.length > 4e6) return [{ at: s, old: x, new: y }];
  const L = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  let i = 0, j = 0, h = null;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { if (h) out.push(h); h = null; i++; j++; continue; }
    h ??= { at: s + j, old: [], new: [] };
    if (j >= y.length || (i < x.length && L[i + 1][j] >= L[i][j + 1])) h.old.push(x[i++]); else h.new.push(y[j++]);
  }
  if (h) out.push(h);
  return out.filter(c => c.old.concat(c.new).some(l => l.trim()));
}
const lines = (n, word) => `${n} ${n === 1 ? 'line' : 'lines'} ${word}`;
function nameHunk(h) {
  const o = h.old.filter(l => l.trim()), n = h.new.filter(l => l.trim());
  if (!n.length) return o.length === 1 ? `the line that is gone: "${short(o[0])}"` : `${lines(o.length, 'that are gone')}, from "${short(o[0], 70)}"`;
  if (!o.length) return n.length === 1 ? `the new line: "${short(n[0])}"` : `${lines(n.length, 'that are new')}, from "${short(n[0], 70)}"`;
  return `the line "${short(n[0], 80)}", before: "${short(o[0], 80)}"${o.length + n.length > 2 ? ', and what follows' : ''}`;
}

// Every call of a tool list or an OpenAPI document, by name, and what the calls share.
const nameOfTool = t => (t.function || t).name;
function callsOf(source) {
  if (Array.isArray(source)) return { calls: Object.fromEntries(source.map(t => [nameOfTool(t), t])), rest: null };
  const calls = {}, { paths, info, ...rest } = source;
  for (const [p, item] of Object.entries(paths || {})) for (const [m, op] of Object.entries(item)) if (/^(get|put|post|delete|patch|head|options)$/.test(m)) calls[`${m.toUpperCase()} ${p}`] = op;
  return { calls, rest };
}
function withCall(source, id, call) { // call undefined: without it
  if (Array.isArray(source)) { const i = source.findIndex(t => nameOfTool(t) === id); return call ? (i < 0 ? [...source, call] : source.map((t, k) => (k === i ? call : t))) : source.filter(t => nameOfTool(t) !== id); }
  const [m, p] = id.split(' '), item = { ...source.paths[p] };
  if (call) item[m.toLowerCase()] = call; else delete item[m.toLowerCase()];
  return { ...source, paths: { ...source.paths, [p]: item } };
}
const MANY = 8; // More changed places than this are put back together, not one by one.

// The changes of the agent, each with a function that gives the new test with only this change taken back.
export function parts(old, now) {
  const out = [], add = (kind, name, back) => out.push({ kind, name, back });
  if (old.model && now.model && old.model !== now.model) add('model', `the model: ${now.model}, before: ${old.model}`, t => ({ ...t, model: old.model }));
  const hs = hunks(old.instructions, now.instructions);
  if (hs.length > MANY) add('instructions', `the instructions, in ${hs.length} places`, t => ({ ...t, instructions: old.instructions }));
  else for (const h of hs) add('instructions', `in the instructions, ${nameHunk(h)}`, t => { const l = now.instructions.split('\n'); l.splice(h.at, h.new.length, ...h.old); return { ...t, instructions: l.join('\n') }; });
  const a = callsOf(old.source), b = callsOf(now.source), found = [];
  const rules = (t, source) => { const known = new Set(operations(source, {}).map(o => o.id)); return Object.fromEntries(Object.entries({ ...old.rules, ...t.rules }).filter(([id]) => known.has(id))); };
  const give = change => t => { const source = change(t.source); return { ...t, source, rules: rules(t, source) }; };
  for (const id of new Set([...Object.keys(a.calls), ...Object.keys(b.calls)])) {
    const x = a.calls[id], y = b.calls[id];
    if (same(x, y)) continue;
    const text = c => { const f = c?.function || c || {}; return f.description || f.summary || ''; }, only = x && y && text(x) !== text(y) && same({ ...(x.function || x), description: 0, summary: 0 }, { ...(y.function || y), description: 0, summary: 0 });
    found.push([!x ? `the new call ${id}` : !y ? `the call ${id}, which is gone` : only ? `the description of ${id}` : `the call ${id}`, give(s => withCall(s, id, x))]);
  }
  if (!same(a.rest, b.rest)) found.push(['the parts that the calls of the document share', give(s => ({ ...a.rest, info: s.info, paths: s.paths }))]);
  if (found.length > MANY) add('calls', `${found.length} calls: ${found.slice(0, 4).map(f => f[0].replace(/^the (call |new call |description of )?/, '')).join(', ')} and more`, give(() => old.source));
  else for (const [name, back] of found) add('calls', name, back);
  return out;
}
function testChanges(old, now) {
  const by = l => new Map(l.map(t => [t.name, t])), a = by(old.tasks), b = by(now.tasks), out = [];
  const fresh = [...b.keys()].filter(k => !a.has(k)), gone = [...a.keys()].filter(k => !b.has(k)), other = [...b.keys()].filter(k => a.has(k) && !same(a.get(k), b.get(k)));
  const say = (list, w) => list.length && out.push(`${w}: ${list.slice(0, 5).map(x => `"${x}"`).join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}`);
  say(fresh, many(fresh, 'new')); say(gone, many(gone, 'removed')); say(other, many(other, 'changed'));
  if (!same(old.data, now.data)) out.push('the records of the copy');
  if (!same(old.rules || {}, now.rules || {})) out.push('the rules of the copy');
  return out;
}
const many = (l, w) => `${w} ${l.length === 1 ? 'task' : 'tasks'}`;

// ---------- your own program as the agent ----------

// The copy as a real server: your API under its own paths, each tool under /tools/<name>, and all of them as an MCP server under /mcp.
export function serve(copy, test, HTTP_TOOL, version) {
  const prefix = (() => { const u = test.source.servers?.[0]?.url || test.source.basePath || ''; try { return new URL(u, 'http://x').pathname.replace(/\/$/, ''); } catch { return ''; } })();
  const isApi = !!test.api, tools = isApi ? [HTTP_TOOL] : copy.ops.map(o => o.tool), run = (name, args) => (isApi ? copy.http(args) : copy.tool(name, args));
  const rpc = m => {
    if (m.id === undefined) return null;
    const ok = result => ({ jsonrpc: '2.0', id: m.id, result });
    if (m.method === 'initialize') return ok({ protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'api', version } });
    if (m.method === 'ping') return ok({});
    if (m.method === 'tools/list') return ok({ tools });
    if (m.method !== 'tools/call') return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'unsupported' } };
    const r = run(m.params.name, m.params.arguments || {});
    return ok({ content: [{ type: 'text', text: JSON.stringify(r.body) }], isError: r.status >= 400 });
  };
  const server = http.createServer((q, r) => {
    let b = '';
    q.on('data', d => { b += d; }).on('end', () => {
      const send = (status, body) => { r.writeHead(status, { 'content-type': 'application/json' }); r.end(body === undefined ? '' : JSON.stringify(body)); };
      const path = q.url.split('?')[0];
      let body;
      try { body = b ? (/urlencoded/.test(q.headers['content-type'] || '') ? Object.fromEntries(new URLSearchParams(b)) : JSON.parse(b)) : undefined; } catch { return send(400, { error: 'the body is not valid JSON' }); }
      if (path === '/mcp') {
        if (q.method !== 'POST') return send(405);
        const out = [].concat(body).map(rpc).filter(Boolean);
        return out.length ? send(200, Array.isArray(body) ? out : out[0]) : send(202);
      }
      if (!isApi && path === '/tools') return send(200, tools);
      const res = !isApi ? (path.startsWith('/tools/') ? copy.tool(decodeURIComponent(path.slice(7)), body || {}) : { status: 404, body: { error: 'no such path' } })
        : copy.http({ method: q.method, path: prefix && q.url.startsWith(prefix + '/') ? q.url.slice(prefix.length) : q.url, body });
      send(res.status, res.body);
    });
  });
  return new Promise(done => server.listen(0, '127.0.0.1', () => done(server)));
}

// The line of an error output that says what went wrong: "TypeError: …", "anthropic.BadRequestError: …". A stack trace comes before or after it.
const reason = err => { const l = err.trim().split('\n').filter(x => x.trim()); return l.findLast(x => /^\s*(\w+\.)*\w*(Error|Exception)\b.*:/.test(x)) || l.slice(-3).join(' '); };

function runAgent({ HTTP_TOOL, VERSION, expand }) {
  return async ({ test, task, command, timeout }) => {
    const copy = createCopy({ source: test.source, data: { ...test.data, ...expand(task.data) }, rules: { ...test.rules, ...task.rules }, faults: task.faults });
    const server = await serve(copy, test, HTTP_TOOL, VERSION), url = `http://127.0.0.1:${server.address().port}`, started = Date.now();
    const request = task.request + (task.kind === 'answer' ? '\n\nEnd your last message with a line "ANSWER: <value>": the value you were asked for. Write nothing after it.' : '');
    const { out, err, code, late } = await new Promise(done => {
      const p = spawn(command, { shell: true, cwd: test.base, detached: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, JUST_API_URL: url, JUST_API_MCP_URL: url + '/mcp', JUST_API_REQUEST: request } });
      let out = '', err = '', late = false;
      const timer = setTimeout(() => { late = true; try { process.kill(-p.pid); } catch { p.kill(); } }, timeout);
      p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err += d; }); p.stdin.on('error', () => {});
      p.on('error', e => { clearTimeout(timer); done({ out, err: e.message, code: 1 }); });
      p.on('close', code => { clearTimeout(timer); done({ out, err, code, late }); });
      p.stdin.end(request);
    });
    server.closeAllConnections?.(); server.close();
    const last = out.trim().split('\n').at(-1) || '', answer = [...out.matchAll(/ANSWER:\s*(.+)/g)].at(-1)?.[1]?.trim() ?? (last.trim() || null);
    // A program that stops with an error has not done its task, so the run counts as wrong.
    const crash = late ? `Your program did not end within ${timeout / 1000} seconds.` : code ? `Your program ended with exit code ${code}: ${short(reason(err) || last, 300)}` : null;
    return { task: task.name, model: 'your agent', error: null, crash, writes: copy.writes, answer, text: out, calls: copy.calls, notes: [...copy.notes], cost: null, served: [], seconds: Math.round((Date.now() - started) / 100) / 10 };
  };
}

// ---------- the command ----------

const FAILS = new Set(['worse', 'new, wrong']);
const WORD = { ok: 'Right', worse: 'Got worse', 'not steady': 'Not steady, before as well', small: 'Wrong at times', unclear: 'Unclear', before: 'Wrong before too', new: 'New, right', 'new, wrong': 'New, wrong', none: 'Not tested' };

export async function regress(file, cli) {
  const { VERSION, FREE, HTTP_TOOL, agreed, argv, expand, extras, flag, licensed, loadTest, named, needs, runTask, why, work } = cli;
  const stop = m => { console.error(m); process.exit(2); }, has = n => argv.includes('--' + n), json = has('json'), print = console.log;
  if (json) console.log = () => {};
  const test = await loadTest(file), at = f => join(test.base, named(test.path, f)), path = at('accepted.json'), known = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
  const save = has('save'), agent = flag('agent', test.agent), model = agent ? null : flag('model', test.model || known?.model);
  if (!agent && !model) stop('Which model does your agent use? Say it once: just-api test --save --model claude-haiku-5-5, or write "model" into the test file.');
  if (!known && !save) stop(`Nothing is accepted yet. On a version of your agent that works, run: just-api test --save${test.agent || !agent ? '' : ' --agent "…"'}\nIt keeps the result in ${named(test.path, 'accepted.json')}. Commit that file with your test.`);
  if (known && !!known.agent !== !!agent) stop(`The accepted result was made ${known.agent ? 'with your own program (--agent)' : 'with --model'}. Do the same now, or accept a new one with --save.`);
  const runs = Math.max(1, Number(flag('runs', save ? 10 : 5))), more = 10, parallel = Math.max(1, Number(flag('parallel', 6))), cap = Number(flag('max-cost', 5)), timeout = 1000 * Number(flag('timeout', 240));
  if (![runs, parallel, cap, timeout].every(Number.isFinite)) stop('--runs, --parallel, --max-cost and --timeout must be numbers.');

  const now = { ...test, model, agent }, raw = { model: model ?? undefined, agent: agent ?? undefined, instructions: test.instructions, source: test.source, data: test.raw, rules: test.rules || {}, tasks: test.tasks };
  const old = known && { ...test, ...known, data: expand(known.data) };
  const changed = known ? parts(known, raw) : [], tested = known ? testChanges(known, raw) : [];
  // The checks that need no model come first.
  const faults = (t, m) => (!Array.isArray(t.source) || isOpenAI(m) ? [] : refusals({ model: m, max_tokens: 1024, messages: [{ role: 'user', content: 'x' }], tools: t.source.map(x => x.function || x).map(x => ({ name: x.name, description: x.description, input_schema: x.input_schema || x.inputSchema || x.parameters || { type: 'object' } })) }).filter(f => /tool/i.test(f.message)).map(f => f.message.replace(/^tools\.(\d+)/, (_, i) => `The call ${nameOfTool(t.source[i])}: tools.${i}`)));
  const s = model && nameOf(model) ? statusOf(model) : null, notes = [], stops = [];
  if (s?.state === 'off' || s?.state === 'wrong') stops.push(s.say.replace(/`/g, ''));
  else if (s?.state === 'soon') notes.push(s.say.replace(/`/g, ''));
  const life = isOpenAI(model) ? lifeOf(model) : null, gone = !agent && known?.model && (isOpenAI(known.model) ? lifeOf(known.model)?.off || lifeOf(known.model)?.moved : statusOf(known.model).state === 'off'), usage = [model, known?.model].some(isOpenAI) ? 'Model usage' : 'Claude usage';
  if (life) (life.off ? stops : notes).push(life.say);
  if (gone && model !== known.model) notes.push(`${known.model} ${isOpenAI(known.model) && lifeOf(known.model)?.moved ? `is answered by ${lifeOf(known.model).next} now` : 'no longer answers'}, so only the runs you saved on ${known.date.slice(0, 10)} are compared.`);
  if (model) { const was = new Set(known ? faults(known, known.model) : []); for (const f of faults(test, model)) (was.has(f) || !known ? notes : stops).push(`The Claude API refuses a request with this tool. ${f}`); }

  let tasks = test.tasks, left = 0;
  if (tasks.length > FREE) {
    const l = await licensed();
    if (l.why) console.log(l.why);
    if (!l.ok) { left = tasks.length - FREE; tasks = tasks.slice(0, FREE); notes.push(`${left} more ${left === 1 ? 'task was' : 'tasks were'} not tested. The free version tests the first ${FREE}. The others ${needs(l).replace(/\n/g, ' ')}`); }
  }
  const before = new Map((known?.results || []).map(r => [r.task, r])), isNew = t => !!known && !before.has(t.name);
  const changes = [...changed.map(p => p.name), ...tested];
  if (known && (changes.length || !has('lines'))) console.log(changes.length ? `Changed since the version you accepted on ${known.date.slice(0, 10)}:\n${changes.map(c => '  ' + c).join('\n')}\n` : `Nothing that ${agent ? 'the test file names' : 'your agent reads'} has changed since ${known.date.slice(0, 10)}.`);
  const each = known?.cost_per_run, guess = each ? `, about $${(tasks.length * runs * each).toFixed(2)}` : '';
  if (has('list')) { console.log(`${tasks.length} tasks, ${runs} runs each${guess}. More only for tasks that go wrong.`); if (json) print(JSON.stringify({ changes, tasks: tasks.length, runs, stops, notes }, null, 1)); return; }

  const job = (as, t, task) => ({ as, test: t, task, model: t.model, command: agent, timeout }), use = agent ? runAgent({ HTTP_TOOL, VERSION, expand }) : runTask;
  let spent = 0, stopped = false;
  const all = [];
  const go = async jobs => { if (!jobs.length) return; const r = await work(jobs, { parallel, cap, spent, run: use }); spent = r.spent; stopped ||= r.stopped; all.push(...r.results); };
  const times = (n, f) => Array.from({ length: n }, f).flat();

  // ---------- save ----------
  const finger = JSON.stringify(raw), last = at('test-runs.json');
  if (save) {
    const kept = !agent && existsSync(last) ? JSON.parse(readFileSync(last, 'utf8')) : null;
    if (kept?.finger === finger && tasks.every(t => kept.runs.filter(r => r.as === 'now' && r.task === t.name && !r.error).length >= 5) && !has('always')) { all.push(...kept.runs.filter(r => r.as === 'now')); console.log('Using the runs of the last test. Nothing has changed since then.'); }
    else { console.log(`${tasks.length} tasks, ${runs} runs each ${agent ? 'with your program' : 'on ' + model}.`); await go(times(runs, () => tasks.map(t => job('now', now, t)))); }
    if (all.every(r => r.error)) stop(`\nEvery run failed. First error: ${all[0]?.error}`);
    if (stopped) stop(`Stopped at $${spent.toFixed(2)}, before all runs were done. Nothing was saved. Raise --max-cost.`);
    if (agent && !all.some(r => r.calls.length)) stop('Your program never called the copy of your API. It must use the address in the environment variable JUST_API_URL, or the MCP server in JUST_API_MCP_URL.');
    const ops = operations(test.source, test.rules), results = tasks.map(t => { const mine = all.filter(r => r.task === t.name && !r.error), expected = t.expected || agreed(t, mine); return { task: t.name, ...(t.expected ? {} : { expected }), right: expected ? mine.filter(r => !r.crash && extras(t, expected, r, ops)).length : 0, runs: mine.length }; });
    const costs = all.map(r => r.cost).filter(c => c != null);
    writeFileSync(path, JSON.stringify({ made_with: `Just API ${VERSION}`, date: new Date().toISOString(), results, ...(isOpenAI(model) && { served: answered(all) }), ...(costs.length && { cost_per_run: Number((costs.reduce((a, b) => a + b, 0) / costs.length).toPrecision(3)) }), ...raw }, null, 1) + '\n');
    console.log('');
    for (const r of results) console.log(`${String(r.right).padStart(3)}/${r.runs}  ${r.task}${r.expected === null ? '  The runs did not agree. Write the right outcome into the test file.' : ''}`);
    for (const t of tasks) { const e = t.expected || results.find(r => r.task === t.name).expected, bad = e && all.find(r => r.task === t.name && !r.error && (r.crash || !extras(t, e, r, ops))); if (bad) console.log(`\n${t.name}: ${bad.crash || why(t, e, bad).slice(0, 3).join(' ')}`); }
    for (const n of [...stops, ...notes]) console.log('Note: ' + n);
    console.log(`\nAccepted, in ${path}. Commit this file. After each change run: just-api test${costs.length ? `\n${usage}: $${spent.toFixed(2)}` : ''}`);
    if (json) print(JSON.stringify({ accepted: path, results }, null, 1));
    return;
  }

  // ---------- which lines matter ----------
  if (has('lines')) {
    if (changed.length || tested.length) stop('The instructions or the test have changed since the version you accepted. Run just-api test first, and just-api test --save when it is right.');
    if (agent) stop('--lines changes the instructions in the test file. Your own program has its own, so this works only with --model.');
    const rows = test.instructions.split('\n'), use = rows.map((l, i) => ({ l, i })).filter(x => x.l.trim() && rows.indexOf(x.l) === x.i), ops = operations(test.source, test.rules);
    const sound = tasks.filter(t => before.get(t.name)?.right === before.get(t.name)?.runs), out = tasks.filter(t => !sound.includes(t));
    if (!sound.length) stop('No task went right in every run when you accepted this version. Correct the test or the instructions first.');
    console.log(`${use.length} lines, ${sound.length} tasks, ${runs} runs each on ${model}${each ? `, about $${(use.length * sound.length * runs * each).toFixed(2)}` : ''}. More only where a task goes wrong.`);
    if (each && use.length * sound.length * runs * each > cap) notes.push(`This needs more than $${cap}. Raise --max-cost to test every line.`);
    const without = x => ({ ...now, instructions: rows.filter((l, i) => l !== x.l).join('\n') }), as = x => 'line ' + (x.i + 1);
    const tally = (x, t) => { const v = all.filter(r => r.as === as(x) && r.task === t.name && !r.error), e = t.expected || before.get(t.name).expected; return { right: v.filter(r => extras(t, e, r, ops)).length, runs: v.length }; };
    await go(use.flatMap(x => times(runs, () => sound.map(t => job(as(x), without(x), t)))));
    const wrong = use.flatMap(x => sound.filter(t => { const n = tally(x, t); return n.right < n.runs; }).map(t => [x, t]));
    if (wrong.length) { console.log(`\n${wrong.length === 1 ? 'One task' : wrong.length + ' tasks'} went wrong at least once without a line. ${more} more runs.`); await go(times(more, () => wrong.map(([x, t]) => job(as(x), without(x), t)))); }
    const list = use.map(x => ({ line: x.i + 1, text: x.l, tasks: sound.map(t => ({ task: t.name, ...tally(x, t) })).filter(n => chance(n, before.get(n.task)) < SURE), tested: sound.every(t => tally(x, t).runs >= Math.min(runs, 3)) }));
    const needed = list.filter(x => x.tasks.length), idle = list.filter(x => !x.tasks.length && x.tested), headline = `${needed.length} of ${list.length} lines are protected by a task`;
    if (out.length) notes.push(`Left out, because they did not go right in every run when you accepted this version: ${out.map(t => t.name).join(', ')}.`);
    if (stopped) notes.push(`Stopped at $${spent.toFixed(2)}, before every line was tested. Raise --max-cost to finish.`);
    const r = { made_with: `Just API ${VERSION}`, date: new Date().toISOString(), test: test.name || 'My agent', model, headline, lines: list, notes, spent_usd: Math.round(spent * 1e4) / 1e4, runs: all.length };
    const text = [`# ${headline}`, `${r.test} on ${model}, ${r.date.slice(0, 10)}. One line at a time was taken out of the instructions.`,
      needed.length ? `## A task fails without these lines\n\n${needed.map(x => `- ${x.line}: \`${x.text.trim()}\`\n${x.tasks.map(t => `  - ${t.task}: ${t.right} of ${t.runs} right without it`).join('\n')}`).join('\n')}` : '',
      idle.length ? `## No task noticed that these lines were gone\n\n${idle.map(x => `- ${x.line}: \`${x.text.trim()}\``).join('\n')}\n\nEither ${model} does not need the line, or no task tests it. If the line matters, add a task that fails without it.` : '',
      notes.length ? `Notes:\n\n${notes.map(n => '- ' + n).join('\n')}` : '', `${usage}: $${spent.toFixed(2)}. Made with [${r.made_with}](https://just-api.ai/agent-regression-test).`].filter(Boolean).join('\n\n') + '\n';
    writeFileSync(at('test-lines.json'), JSON.stringify(r, null, 1)); writeFileSync(at('test-lines.md'), text);
    console.log(`\n${text}\nReport: ${at('test-lines.md')}`);
    if (json) print(JSON.stringify(r, null, 1));
    return;
  }

  // ---------- test ----------
  const report = r => {
    const text = markdown(r);
    writeFileSync(at('test-report.json'), JSON.stringify(r, null, 1)); writeFileSync(at('test-report.md'), text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
    if (json) print(JSON.stringify(r, null, 1));
    process.exitCode = r.exit;
  };
  const base = { made_with: `Just API ${VERSION}`, date: new Date().toISOString(), test: test.name || 'My agent', accepted_on: known.date, model: model ?? undefined, changes, usage };
  if (stops.length) { for (const x of stops) console.log('STOP  ' + x); console.log('\nNo run was started, because ' + (life?.off ? 'this model no longer answers.' : 'Claude would refuse every request.')); return report({ ...base, headline: life?.off ? 'This model no longer answers' : 'Claude would refuse this version', exit: 1, stops, tasks: [], notes, spent_usd: 0 }); }
  if (!agent && !changes.length && !has('always')) { for (const n of notes) console.log('Note: ' + n); console.log('No runs needed. ' + usage + ': $0.00. To test anyway: --always'); return report({ ...base, headline: 'Nothing has changed', exit: 0, stops, tasks: [], notes, spent_usd: 0 }); }

  console.log(`${tasks.length} tasks, ${runs} runs each ${agent ? 'with your program' : 'on ' + model}${guess}. More only for tasks that go wrong.`);
  await go(times(runs, () => tasks.map(t => job('now', now, t))));
  if (all.length && all.every(r => r.error)) stop(`\nEvery run failed. First error: ${all[0].error}`);
  if (agent && all.length && !all.some(r => r.calls.length) && !all.some(r => r.crash)) stop('Your program never called the copy of your API. It must use the address in the environment variable JUST_API_URL, or the MCP server in JUST_API_MCP_URL.');

  const opsNow = operations(test.source, test.rules), opsOld = operations(old.source, old.rules), oldTask = t => known.tasks.find(x => x.name === t.name);
  const expected = t => t.expected || before.get(t.name)?.expected || agreed(t, all.filter(r => r.as === 'now' && r.task === t.name && !r.error));
  const good = (t, r) => { if (r.crash) return false; const was = r.as === 'accepted', task = was ? oldTask(t) : t, e = was ? task.expected || before.get(t.name)?.expected : expected(t); return !!e && !!extras(task, e, r, was ? opsOld : opsNow); };
  const count = (t, as) => { const v = all.filter(r => r.as === as && r.task === t.name && !r.error); return { right: v.filter(r => good(t, r)).length, runs: v.length }; };
  const differs = changed.length || tested.length; // Without a change, the accepted version is this version, and its first runs are the comparison.
  const past = t => { const c = count(t, 'accepted'), b = before.get(t.name); return c.runs ? c : b ? { right: b.right, runs: b.runs, kept: true } : null; };
  const verdict = t => {
    const n = count(t, 'now'), o = past(t);
    if (!n.runs) return 'none';
    if (n.right === n.runs) return isNew(t) ? 'new' : 'ok';
    if (isNew(t)) return n.runs > runs && n.right / n.runs >= 0.8 ? 'small' : 'new, wrong';
    if (!n.right && !o.right) return 'before';
    const p = chance(n, o);
    return p < SURE ? 'worse' : p < OPEN ? 'unclear' : o.right < o.runs ? 'not steady' : 'small';
  };
  // A task that never went right, neither before nor now, needs no more runs.
  const suspects = tasks.filter(t => { const n = count(t, 'now'); return n.runs && n.right < n.runs && verdict(t) !== 'before'; });
  if (suspects.length) console.log(`\n${suspects.length === 1 ? 'One task' : suspects.length + ' tasks'} went wrong at least once. Running ${suspects.length === 1 ? 'it' : 'them'} ${more} more times${!agent && differs && !gone ? ', and the version you accepted as well' : ''}.`);
  const again = list => times(more, () => list.flatMap(t => [job('now', now, t), ...(!agent && differs && !gone && !isNew(t) ? [job('accepted', old, oldTask(t))] : [])]));
  await go(again(suspects));
  const open = suspects.filter(t => verdict(t) === 'unclear');
  if (open.length) { console.log(`\nStill unclear: ${open.map(t => t.name).join(', ')}. ${more} more.`); await go(again(open)); }

  // Which change did it: this version with one change taken back at a time.
  const worse = tasks.filter(t => verdict(t) === 'worse'), causes = new Map(), look = worse.slice(0, 5);
  if (worse.length && changed.length > 1) {
    console.log('\nLooking for the change that did it.');
    const back = changed.flatMap((p, i) => { try { const t = p.back(now); operations(t.source, t.rules); return [{ ...p, as: 'without ' + i, test: t }]; } catch { return []; } });
    await go(times(8, () => look.flatMap(t => back.map(b => job(b.as, b.test, t)))));
    const right = (t, as, ops) => { const v = all.filter(r => r.as === as && r.task === t.name && !r.error); return { right: v.filter(r => extras(t, expected(t), r, ops)).length, runs: v.length }; };
    for (const t of look) causes.set(t.name, back.map(b => ({ change: b.name, ...right(t, b.as, operations(b.test.source, b.test.rules)) })).filter(c => c.runs >= 5 && c.right / c.runs >= 0.8 && chance(count(t, 'now'), c) < SURE).sort((a, b) => b.right / b.runs - a.right / a.runs));
  } else if (worse.length && changed.length === 1) for (const t of worse) causes.set(t.name, [{ change: changed[0].name, only: true }]);

  writeFileSync(last, JSON.stringify({ finger, runs: all }));
  const list = tasks.map(t => {
    const v = verdict(t), bad = all.find(r => r.as === 'now' && r.task === t.name && !r.error && !good(t, r)), o = past(t), c = causes.get(t.name);
    return { task: t.name, verdict: v, now: count(t, 'now'), accepted: o && { right: o.right, runs: o.runs, ...(o.kept && { kept: true }) }, ...(bad && { request: t.request, instead: bad.crash ? [bad.crash] : expected(t) ? why(t, expected(t), bad) : ['There is no right outcome to compare with. Write one into the test file.'], calls: bad.calls.map(x => ({ call: x.call, input: x.input, status: x.status })), said: bad.text.slice(-600) }), ...(c && { causes: c }), ...(v === 'worse' && changed.length > 1 && !look.includes(t) && { causes_skipped: true }) };
  });
  const late = list.some(x => x.verdict === 'none') || (stopped && !all.some(r => r.as !== 'now') && suspects.length), errors = all.filter(r => r.error).length;
  if (stopped) notes.push(`Stopped at $${spent.toFixed(2)}, before all runs were done. Raise --max-cost to finish.`);
  if (errors) notes.push(`${errors} ${errors === 1 ? 'run' : 'runs'} ended with an error and ${errors === 1 ? 'does' : 'do'} not count.`);
  for (const n of new Set(all.flatMap(r => r.notes))) notes.push(n);
  const other = isOpenAI(model) && model === known.model && known.served?.length ? answered(all.filter(r => r.as === 'now')).filter(m => !known.served.includes(m)) : [];
  if (other.length) notes.push(`${model} is the same name, but ${other.join(' and ')} answered now. When you accepted this version it was ${known.served.join(' and ')}.`);
  const bad = list.filter(x => FAILS.has(x.verdict)), doubt = list.filter(x => ['unclear', 'not steady', 'small'].includes(x.verdict)), exit = bad.length || (has('strict') && doubt.length) ? 1 : late ? 2 : 0;
  const n = list.length, w = list.filter(x => x.verdict === 'worse').length, z = list.filter(x => x.verdict === 'new, wrong').length;
  const headline = w ? `${w} of ${n} tasks got worse` : z ? `${z} new ${z === 1 ? 'task goes' : 'tasks go'} wrong` : late ? 'The test did not finish' : doubt.length ? `No task got clearly worse. ${doubt.length} ${doubt.length === 1 ? 'is' : 'are'} not right every time` : list.some(x => x.verdict === 'before') ? 'No task got worse' : `All ${n} tasks still go right`;
  const r = { ...base, headline, exit, stops, tasks: list, notes, spent_usd: agent || all.every(r => r.cost == null) ? null : Math.round(spent * 1e4) / 1e4, runs: all.length };
  console.log('');
  for (const x of list) {
    console.log(`${WORD[x.verdict].toUpperCase().padEnd(27)} ${x.task}: ${x.now.right} of ${x.now.runs} right${x.accepted ? `, the accepted version ${x.accepted.right} of ${x.accepted.runs}` : ''}`);
    if (x.instead && FAILS.has(x.verdict)) for (const i of x.instead.slice(0, 4)) console.log(' '.repeat(28) + i);
    if (x.verdict === 'worse') for (const l of causeLines(x)) console.log(' '.repeat(28) + l);
  }
  for (const m of notes) console.log('Note: ' + m);
  console.log(`\n${headline}.${exit === 0 && changes.length ? ' To make this the accepted version: just-api test --save' : ''}\nReport: ${at('test-report.md')}\n${agent ? `${all.length} runs of your program` : all.some(r => r.cost != null) ? `${usage}: $${spent.toFixed(2)}` : `${all.length} runs. The price of this model is not known here`}`);
  report(r);
}

const answered = runs => [...new Set(runs.filter(r => !r.error).flatMap(r => r.served ?? []))]; // the models that the provider says it used
function causeLines(x) {
  if (!x.causes) return x.causes_skipped ? ['We looked for the cause on the first five tasks only.'] : [];
  if (!x.causes.length) return ['No single change explains it. Taking back one alone does not repair it.'];
  return x.causes.map(c => (c.only ? `The only change: ${c.change}` : `Taking this change back repairs it (${c.right} of ${c.runs} right): ${c.change}`));
}

// For a pull request: GitHub shows this text on the page of the run.
export function markdown(r) {
  const cell = s => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' '), of = c => (c ? `${c.right} of ${c.runs}` : ''), fail = r.tasks.filter(x => FAILS.has(x.verdict));
  return [`# ${r.headline}`, `${r.test}, ${r.date.slice(0, 10)}, compared with the version accepted on ${r.accepted_on.slice(0, 10)}.`,
    r.stops.length ? r.stops.map(s => '- ' + s).join('\n') : '',
    r.changes.length ? `Changed since then:\n\n${r.changes.map(c => '- ' + c).join('\n')}` : '',
    r.tasks.length ? `| Task | Accepted version | This version | |\n|---|---|---|---|\n${r.tasks.map(x => `| ${cell(x.task)} | ${of(x.accepted)} | ${of(x.now)} | ${FAILS.has(x.verdict) ? `**${WORD[x.verdict]}**` : WORD[x.verdict]} |`).join('\n')}\n\nRuns with the right outcome.` : '',
    ...fail.map(x => [`## ${x.task}`, `> ${x.request.replace(/\n/g, '\n> ')}`, `What it did instead:\n\n${x.instead.map(i => '- ' + i).join('\n')}`, causeLines(x).map(l => `**${l}**`).join('\n\n')].filter(Boolean).join('\n\n')),
    r.notes.length ? `Notes:\n\n${r.notes.map(n => '- ' + n).join('\n')}` : '',
    `${r.spent_usd == null ? '' : `${r.usage || 'Claude usage'}: $${r.spent_usd.toFixed(2)}. `}The agent worked on a copy of the API with invented records. Made with [${r.made_with}](https://just-api.ai/agent-regression-test).`].filter(Boolean).join('\n\n') + '\n';
}
