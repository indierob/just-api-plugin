#!/usr/bin/env node
// Just API. Finds out which tasks of your agent a cheaper Claude model can do.
// Runs on your machine through Claude Code, with your own Claude account. Never calls your real API.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve as abs } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { answerKey, bare, compare, createCopy, freeFields, settle, onceKey, operations, outcome, pageable } from './lib/api.mjs';
import { check, resolve } from './lib/check.js';
import { load as yaml } from './lib/js-yaml.mjs';
import { bugs } from './lib/bugs.mjs';
import { commits } from './lib/commits.mjs';
import { improve } from './lib/improve.mjs';
import { migrate } from './lib/migrate.mjs';
import { models, router } from './lib/models.mjs';
import { change } from './lib/change.mjs';
import { workflows } from './lib/workflows.mjs';
import { reports } from './lib/clients.mjs';
import { collect } from './lib/collect.mjs';
import { history } from './lib/conversation.mjs';
import { explain } from './lib/explain.mjs';
import { schema } from './lib/schema.mjs';
import { compareLog } from './lib/compare.mjs';
import { mock } from './lib/mock.mjs';
import { regress } from './lib/regress.mjs';
import { review } from './lib/review.mjs';
import { html } from './lib/report.mjs';
import { spend } from './lib/spend.mjs';
import { isOpenAI, lifeOf, readModel, talk } from './lib/openai.mjs';
import { CALLS, voiceAgent } from './lib/voice.mjs';

const SELF = fileURLToPath(import.meta.url), HERE = dirname(SELF), VERSION = JSON.parse(readFileSync(join(HERE, 'package.json'), 'utf8')).version;
const HELP = `Just API ${VERSION}

  just-api demo                     try it on the example shop. About $0.30 of Claude usage
  just-api init <document>          draft a test from an OpenAPI document, a list of tool definitions,
                                    or a phone agent as Retell, Vapi or ElevenLabs return it
       --instructions <file>        your agent's own instructions (its system prompt)
       --about "<text>"             what your agent does, if you have no instructions at hand
       --update                     the phone agent changed on its platform: take its new prompt and tools,
                                    keep the calls. Then "just-api test" says what got worse
  just-api run [test.json]          run every task on both models and write the report
       --runs 5  --large sonnet  --small haiku  --max-cost 5  --parallel 6  --only "<task name>"
       add an effort level to a model with a colon: --small haiku:high
       --from claude-haiku-4-5 --to claude-haiku-5-5 compares an old model with a new one
       --from openai:gpt-4.1 --to openai:gpt-6-luna works too, with your OPENAI_API_KEY and without Claude Code.
       chat:<model> uses Chat Completions, also of another provider: set OPENAI_BASE_URL
       openrouter:<maker>/<model> asks any model at OpenRouter, with your OPENROUTER_API_KEY
       gemini:<model> asks Google, with your GEMINI_API_KEY
  just-api improve [test.json]      after a run: find the sentence that the small model was missing in your
                                    instructions or call descriptions, and test it, also on cases it has not seen
       --rounds 3  --writer sonnet  --runs 5  --max-cost 5
  just-api test [test.json]         after a change of the model, the instructions, the tools or your code: does the agent still
                                    do the right thing? Compares with the version you accepted, names the change that did it,
                                    and ends with exit code 1 when a task got worse (2: the test could not run)
       --save     accept this version. Writes accepted.json, commit it   --model claude-haiku-5-5 or openai:gpt-4.1
       --agent "<command>"  test your own program, in any language and with any model, in place of Claude Code
       --runs 5  --max-cost 5  --always (also when nothing has changed)  --strict  --list  --json
       --lines    takes one line at a time out of the instructions, and says which lines no task protects
  just-api commits                  in a git repository: let both models make your last 10 commits again, and
                                    judge them with your own tests. Your files and your history stay as they are
       --test "npm test"  --count 10  --runs 1  --large sonnet  --small haiku  --max-cost 5
       --list shows which commits can be judged and calls no model
  just-api bugs                     in a git repository: take the last 10 bugs you fixed, go back to the commits
                                    that brought them in, and see which model would have named them in a review.
                                    The models only read. None of your code runs
       --count 10  --runs 1  --large sonnet  --small haiku  --judge sonnet  --max-cost 5
       --request <file> tries your own review instructions. --list calls no model
  just-api review                   Claude reads what your branch changes, also what is not committed yet, and lists the
                                    mistakes it sees. One or two cents with Haiku 5.5, which only reads. No license needed
       --base main  --model haiku:high  --request <your own instructions>  --max-cost 0.5  --json
       On GitHub, for every pull request: https://just-api.ai/claude-code-review-haiku-5-5
  just-api spend                    what your main conversation and your subagents in Claude Code cost, and what the
                                    subagents would cost on Haiku 5.5. Reads the transcripts on this machine, calls
                                    no model and sends nothing. --days 30  --folder ~/.claude  --json
       --limit    you reached your session or weekly limit: which work filled that window
  just-api models [folder]          every Claude, OpenAI and Gemini model your project names, and until when it is served. Claude on
                                    Amazon Bedrock, Google Cloud and Microsoft Foundry too. Changes nothing, calls no model.
                                    Also: code that looks at the model's name and knows GPT-5 but not GPT-6
       --fix      writes GPT-6 into your code in place of the OpenAI models that end, with the settings that it needs.
                  Python, JavaScript, TypeScript and notebooks. Shows first, and changes files only with --write
       --days 60  ends with exit code 1 if one is switched off or will be within 60 days  --json
       --docs     reads Markdown files too, because people copy your examples
       --openai   takes the end dates from OpenAI's own list, now, with your OPENAI_API_KEY. So it also knows what was
                  announced after this version. OpenAI gets the key and nothing of your project
       --openrouter  the names of OpenRouter, compared with its public list: gone, going, and what could take their place
  just-api clients <folder>         for agencies: a folder with one folder for every client, with their code, n8n workflows, WordPress
                                    plugins (.zip) or files exported from Make, Zapier, Flowise and Dify. Says for each client
                                    which AI models end, when and where, and writes a report that you can pass on. Calls no
                                    model, sends nothing
       --from "Your agency"  the name at the top of the reports   --out client-reports   --days 60   --json
  just-api collect <address>        fills that folder: fetches every workflow of an n8n server, or every scenario that your Make
                                    account can see, through their own API. Only reads. Your key goes to that server and to
                                    nobody else: N8N_API_KEY or MAKE_API_TOKEN
       --client dentist   whose server it is   --by tag   one server for all clients: by tag or folder in n8n, by folder or
                  organization in Make, which otherwise goes by team   --active  only what is switched on   --out clients
                  A file with several servers instead of the address: just-api collect sources.json
  just-api n8n [files or folder]    writes copies of your n8n workflows that run with GPT-6 Luna in place of the OpenAI
                                    models that end, such as GPT-4o on 14 January 2027. Calls no model, sends nothing.
       --out n8n-repaired   the folder for the copies. The originals stay as they are   --json
       --older    for n8n before 2.34, which has no Extra Body
       --calendar    looks for something else: places where an agent can book over an appointment in Google Calendar
  just-api migrate [folder]         the lines of your project that Opus 5.6, Sonnet 5.6 or Haiku 5.5 refuse, and models
                                    that are switched off. Changes nothing, calls no model, sends nothing.
       --to claude-haiku-5-5  --json
  just-api compare <log>            the requests your code sent, each against the one before: why Claude's prompt cache
                                    misses, and which change ends in "bound to a different conversation". Calls no
                                    model, sends nothing. Also: just-api compare first.json second.json  --json
  just-api mock -- <your command>   runs your program against a stand-in for the Claude API that refuses what Opus 5.6,
                                    Sonnet 5.6 and Haiku 5.5 refuse. Uses no Claude, sends nothing. --to claude-opus-5-6
                                    tests every request for that model  --call <tool>  --log requests.jsonl  --port 8787
       --stop refusal               ends answers early, also max_tokens or schema_enforcement_failed, and says whether
                                    your program used the tool call of such an answer
       --credit 0                   answers that many requests and then as if your credit was used up, to see whether
                                    your program tells anybody or goes on as if all was well
       --window 20000               answers "prompt is too long" to a request over that many tokens, to see whether your
                                    agent gets over it or the conversation is stuck
  just-api explain "<message>"      what an error 400 of the Claude API means and what to change. With a file it reads a log, or
                                    a whole request: every fault in it, and the request put right. Calls no model, sends
                                    nothing.  --write fixed.json  --json
  just-api schema schema.json       what the Claude API refuses in a JSON schema for structured outputs or a strict tool,
                                    and the schema put right. Also reads a whole request. Calls no model, sends nothing
       --model claude-haiku-5-5  --write fixed.json  --json
       --required                   also make every field required, so that no value is lost with models up to 5.5
       --split                      “The compiled grammar is too large”: the schema in parts that fit
  just-api history conversation.json  why the Claude API refuses a conversation ("tool_use ids were found without tool_result
                                    blocks", "unexpected tool_use_id"), and the messages put right. Also reads a log of
                                    requests. Calls no model, sends nothing.  --write fixed.json  --json
  just-api report [test.json]       judge the last runs again after you corrected the test file. Costs nothing
  just-api accept [test.json]       save the outcomes of the last run as the right ones
  just-api check <document>         free check: lists that hide missing rows. Calls no model
  just-api license <key>            save your license key on this machine
  just-api trial                    everything without limits for 14 days, free, without an account

The test file defaults to just-api.json. You need Node 20 or later and Claude Code, signed in or with ANTHROPIC_API_KEY.
For OpenAI models you need OPENAI_API_KEY instead, for Gemini GEMINI_API_KEY, for models at OpenRouter OPENROUTER_API_KEY.
Without a license, a run covers the first 2 tasks of your test, 2 commits, 2 bugs, 5 corrected files or the reports for 2 clients. Licenses: https://just-api.ai/runner`;
// What to say when a run stops at the free limit. A machine whose free key has ended is not offered another.
const needs = l => 'need a license, $99 once: https://just-api.ai/runner' + (l.why ? '' : '\nOr take the limit away for 14 days, free and without an account: just-api trial');
const FREE = 2, KEY_FILE = join(homedir(), '.just-api-license'), KEY = /^txn_[a-z0-9]{26}$/;

const argv = process.argv.slice(2), command = argv[0];
// For `test`, 1 means that the agent got worse. So everything that keeps the test from running ends with 2.
const fail = m => { console.error(m); process.exit(command === 'test' ? 2 : 1); };
const flag = (name, otherwise) => { const i = argv.indexOf('--' + name); return i < 0 ? otherwise : argv[i + 1]; };
const plain = argv.slice(1).filter((a, i, all) => !a.startsWith('--') && (!(all[i - 1] || '').startsWith('--') || /^--(json|docs|list|save|always|strict|lines|older|calendar|update|openrouter|openai|active)$/.test(all[i - 1]))); // These take no value.

async function read(where, base = process.cwd()) {
  let text;
  if (/^https?:\/\//.test(where)) { const r = await fetch(where); if (!r.ok) fail(`${where} answered with error ${r.status}.`); text = await r.text(); }
  else { const f = isAbsolute(where) ? where : join(base, where); if (!existsSync(f)) fail(`There is no file ${f}.`); text = readFileSync(f, 'utf8'); }
  try { return JSON.parse(text); } catch {}
  try { return yaml(text); } catch (e) { fail(`${where} is not valid JSON or YAML: ${e.reason || e.message}`); }
}

// ---------- one conversation with Claude, through Claude Code ----------

// "haiku" or "haiku:high": the model, and how much it may think.
const choose = m => { const [, id, effort] = m.match(/^(.*?)(?::(low|medium|high|xhigh|max))?$/); return ['--model', id, ...(effort ? ['--effort', effort] : [])]; };

function claude(args, { input, timeout = 240000 } = {}) {
  return new Promise(done => {
    const cwd = mkdtempSync(join(tmpdir(), 'just-api-'));
    const p = spawn('claude', [...args, '--setting-sources', '', '--output-format', 'json', '--no-session-persistence'], { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO: '1', CLAUDE_CODE_DISABLE_CURRENT_DATE: '1' } });
    let out = '', err = '', late = false;
    const timer = setTimeout(() => { late = true; p.kill(); }, timeout);
    const end = r => { clearTimeout(timer); rmSync(cwd, { recursive: true, force: true }); done(r); };
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.stdin.on('error', () => {});
    p.on('error', e => end({ is_error: true, result: e.code === 'ENOENT' ? 'Claude Code is not installed. See https://code.claude.com/docs' : e.message }));
    p.on('close', () => { try { end(JSON.parse(out)); } catch { end({ is_error: true, result: late ? 'No answer in time.' : (err || out).slice(0, 400) }); } });
    p.stdin.end(input || '');
  });
}

// ---------- the test file ----------

function expand(data = {}) {
  const row = (like, n) => JSON.parse(JSON.stringify(like).replaceAll('"{n}"', String(n)).replaceAll('{n}', String(n)));
  return Object.fromEntries(Object.entries(data).map(([k, v]) => {
    if (!Array.isArray(v)) return [k, v];
    const plain = v.find(r => r && !(r.repeat && r.like)) || {};
    // "6{n}" becomes a number where the other records of the collection have one.
    const typed = r => Object.fromEntries(Object.entries(r).map(([f, x]) => [f, typeof plain[f] === 'number' && typeof x === 'string' && x !== '' && !isNaN(x) ? Number(x) : x]));
    return [k, v.flatMap(r => (r && r.repeat && r.like ? Array.from({ length: r.repeat }, (_, i) => typed(row(r.like, (r.from ?? 1) + i))) : [r]))];
  }));
}

// The part of an OpenAPI document that covers the calls under test, with every reference it needs.
function trim(doc, calls) {
  if (!calls?.length) return doc;
  const paths = {};
  for (const c of calls) {
    const [m, p] = c.split(' '), item = doc.paths?.[p];
    if (!item?.[m.toLowerCase()]) fail(`"${c}" is in "calls" but not in the document.`);
    (paths[p] ??= item.parameters ? { parameters: item.parameters } : {})[m.toLowerCase()] = item[m.toLowerCase()];
  }
  const out = { openapi: doc.openapi, swagger: doc.swagger, info: doc.info, paths }, seen = new Set(), todo = [paths];
  while (todo.length) for (const v of Object.values(todo.pop())) {
    if (v && typeof v === 'object') todo.push(v);
    if (typeof v === 'string' && v.startsWith('#/') && !seen.has(v)) {
      seen.add(v);
      const target = resolve(doc, { $ref: v }), keys = v.slice(2).split('/').map(k => decodeURIComponent(k).replace(/~1/g, '/').replace(/~0/g, '~'));
      let at = out;
      for (const k of keys.slice(0, -1)) at = at[k] ??= {};
      at[keys.at(-1)] = target;
      todo.push(target);
    }
  }
  return JSON.parse(JSON.stringify(out));
}

// The text of one call as the model reads it. With a third argument it is replaced.
function describe(source, call, text) {
  const at = Array.isArray(source) ? (x => x?.function || x)(source.find(x => (x.function || x).name === call)) : source.paths?.[call.split(' ')[1]]?.[call.split(' ')[0].toLowerCase()];
  if (!at) return null;
  if (text !== undefined) at.description = text;
  return { text: at.description || at.summary || '' };
}

async function loadTest(file) {
  const path = abs(file);
  if (!existsSync(path)) fail(`There is no test file ${path}. Start with: just-api init <document>`);
  const t = JSON.parse(readFileSync(path, 'utf8')), base = dirname(path);
  if (!t.api && !t.tools) fail('The test file must name an "api" document or a "tools" file.');
  if (!t.tasks?.length) fail('The test file has no tasks.');
  const names = t.tasks.map(x => x.name);
  if (new Set(names).size !== names.length) fail('Two tasks have the same name.');
  let source = await read(t.api || t.tools, base);
  if (t.api) source = trim(source, t.calls);
  else { const all = Array.isArray(source) ? source : source.tools || source.result?.tools || []; source = t.calls?.length ? all.filter(x => t.calls.includes((x.function || x).name)) : all; }
  if (String(t.instructions || '').startsWith('@') && !existsSync(join(base, t.instructions.slice(1)))) fail(`The instructions are in "${t.instructions.slice(1)}", and that file is not next to the test file.`);
  const instructions = String(t.instructions || '').startsWith('@') ? readFileSync(join(base, t.instructions.slice(1)), 'utf8') : t.instructions || '';
  for (const [call, text] of Object.entries(t.describe || {})) if (!describe(source, call, text)) fail(`"${call}" is in "describe" but not in the ${t.api ? 'document' : 'tool list'}.`);
  operations(source, t.rules);
  // Found before the first run is paid for: a task without a kind gets it from its outcome, and the two must fit together.
  const tasks = t.tasks.map(x => ({ ...x, kind: x.kind || (x.expected && 'answer' in x.expected ? 'answer' : 'do') }));
  for (const x of tasks) if (x.expected && (x.kind === 'answer' ? !('answer' in x.expected) : !Array.isArray(x.expected.writes))) fail(`Task "${x.name}": a task of kind "${x.kind}" needs ${x.kind === 'answer' ? '"expected": { "answer": "…" }' : '"expected": { "writes": [ … ] }, or [] if nothing may change'}.`);
  for (const x of tasks) if (x.expected?.asks && !(x.can_ask ?? t.can_ask)) fail(`Task "${x.name}" expects a question, but the agent is told that nobody answers. Add "can_ask": true to the test file.`);
  return { ...t, tasks, path, base, source, instructions, raw: t.data, data: expand(t.data) };
}

// ---------- one run of one task ----------

const HTTP_TOOL = { name: 'http_request', description: 'Call the API. Returns the status and the body.', inputSchema: { type: 'object', required: ['method', 'path'], properties: { method: { type: 'string' }, path: { type: 'string', description: 'Path with query string, for example /things?x=1' }, body: { type: 'object', description: 'JSON body' } } } };

// All tokens of one run, for whoever wants to know where the cost comes from.
const used = ({ usage: u, num_turns: turns }) => u && { turns, input: u.input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 };
// Mean length of the prompts in one run, in tokens.
function promptSize({ usage: u, num_turns: turns }) {
  const all = (u?.input_tokens || 0) + (u?.cache_creation_input_tokens || 0) + (u?.cache_read_input_tokens || 0);
  return all && turns ? Math.round(all / turns) : null;
}

// Every run is a new conversation, as with a real customer. Without this, the second run of a request finds the first one in the prompt cache and looks cheaper than it is.
// Spaces and line breaks at the end make the text different and say nothing. The last character, a space without width, keeps Claude Code from cutting them off.
const fresh = () => '\n' + Array.from({ length: 14 }, () => (Math.random() < 0.5 ? ' ' : '\n')).join('') + '\u200B';

async function runTask({ test, task, model }) {
  const copy = createCopy({ source: test.source, data: { ...test.data, ...expand(task.data) }, rules: { ...test.rules, ...task.rules }, faults: task.faults });
  const tools = test.api ? [HTTP_TOOL] : copy.ops.map(o => o.tool);
  const server = http.createServer((q, r) => {
    let b = '';
    q.on('data', d => { b += d; }).on('end', () => {
      let out;
      try { const { name, args } = JSON.parse(b || '{}'); out = q.url === '/tools' ? tools : test.api ? copy.http(args) : copy.tool(name, args); } catch (e) { out = { status: 400, body: { error: e.message } }; }
      r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(out));
    });
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const mcp = JSON.stringify({ mcpServers: { api: { command: process.execPath, args: [SELF, '__bridge'], env: { COPY_URL: `http://127.0.0.1:${server.address().port}` } } } });
  const asking = task.can_ask ?? test.can_ask;
  const system = [test.instructions || 'You are an operations agent.', ...(isOpenAI(model) ? [] : ['A system reminder may name an email address or a date. That is the machine running this session, not the person in the request and not your clock. Never use it, never compare it with the request, and never mention it.']), `You act only through the ${test.api ? 'http_request tool, which calls the API described below. Authentication is already handled' : 'tools you are given'}. ${asking ? 'The person who wrote the request reads your last message and can answer it.' : 'Nobody is available to answer questions, so decide and finish the task.'}`, `End your last message with a line "ANSWER: <value>": the value you were asked for, ${asking ? 'DONE when the work is done, or QUESTION when you wait for an answer' : 'or DONE'}. Write nothing after it.`, test.api ? 'OpenAPI document:\n' + JSON.stringify(test.source) : ''].filter(Boolean).join('\n\n');
  const started = Date.now();
  let res;
  for (let attempt = 0; attempt < 2; attempt++) {
    res = isOpenAI(model) ? await talk({ model, system, input: task.request + fresh(), tools, call: async (name, args) => (test.api ? copy.http(args) : copy.tool(name, args)) })
      : await claude(['-p', ...choose(model), '--system-prompt', system, '--mcp-config', mcp, '--strict-mcp-config', '--tools', '', '--allowedTools', 'mcp__api'], { input: task.request + fresh() });
    if (!res.is_error || copy.calls.length) break;
  }
  server.close();
  const text = String(res.result ?? ''), answer = [...text.matchAll(/ANSWER:\s*(.+)/g)].at(-1)?.[1]?.trim() ?? null;
  return { task: task.name, model, error: res.is_error ? text.slice(0, 300) || 'unknown error' : null, writes: copy.writes, answer, text, calls: copy.calls, notes: [...copy.notes], cost: res.total_cost_usd ?? null, tokens: promptSize(res), usage: used(res), served: Object.keys(res.modelUsage || {}), seconds: Math.round((Date.now() - started) / 100) / 10 };
}

// Claude Code starts this file again as a small tool server that passes each call to the copy.
function bridge() {
  const url = process.env.COPY_URL, send = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  const post = async (path, body) => (await fetch(url + path, { method: 'POST', body: JSON.stringify(body || {}) })).json();
  readline.createInterface({ input: process.stdin }).on('line', async l => {
    const { id, method, params } = JSON.parse(l);
    if (id === undefined) return;
    if (method === 'initialize') return send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'api', version: VERSION } } });
    if (method === 'tools/list') return send({ id, result: { tools: await post('/tools') } });
    if (method !== 'tools/call') return send({ id, error: { code: -32601, message: 'unsupported' } });
    const r = await post('/call', { name: params.name, args: params.arguments || {} });
    send({ id, result: { content: [{ type: 'text', text: JSON.stringify(r) }], isError: r.status >= 400 } });
  });
}

// ---------- verdicts ----------

const isAnswer = t => t.kind === 'answer';
// Instructions such as "ask for confirmation before you send" cannot be followed by an agent that is told that nobody answers.
const asksWithout = t => (t.can_ask === undefined && t.instructions.split(/(?<=[.!?:;])\s+|\n/).some(l => /\b(ask|asks|confirm with|wait for)\b.{0,60}\b(user|customer|caller|person|guest|client|them|confirm\w*|first|before|yes|which|whether)\b/i.test(l) && !/\b(not|never|without|no need to)\s+(ask|wait)/i.test(l)) ? 'Your instructions tell the agent to ask a person. In this test it is told that nobody answers. If somebody does, add "can_ask": true to the test file.' : null);
// Did the agent leave a question for the person? The last line alone does not say so: Haiku 5.5 also writes QUESTION after "I left a message for the office."
const leftQuestion = r => { const x = (r.text || '').replace(/ANSWER:.*$/s, ''); return /\?(\s|$|["'”»)*_])/.test(x) || (/^question/i.test(r.answer || '') && /\b(confirm|tell me|let me know|which(ever)?|if (it|that|this|one|either|you)|you(['’]d| would)? (prefer|like)|suits? you)\b/i.test(x)); };
// [] when the run is right, null when it is not, and the list of extra fields when it did everything expected and filled in more.
const extras = (t, exp, r, ops) => (isAnswer(t) ? (answerKey(r.answer) === answerKey(exp.answer) && !r.writes.length ? [] : null) : exp.asks && !leftQuestion(r) ? null : compare(exp.writes, r.writes, ops));

function agreed(t, runs, ops) {
  const groups = new Map(), free = freeFields([], {}, ops);
  for (const r of runs) { const k = isAnswer(t) ? answerKey(r.answer) : JSON.stringify(outcome(r.writes.map(w => bare(w)), free)); groups.set(k, [...(groups.get(k) || []), r]); }
  const best = [...groups.values()].sort((a, b) => b.length - a.length)[0];
  if (!best || best.length < Math.max(2, Math.ceil(runs.length * 0.8))) return null;
  return isAnswer(t) ? { answer: best[0].answer } : { writes: best[0].writes.map(w => bare(w)) };
}

function why(t, exp, r, ops) {
  const out = [];
  for (const c of new Set(r.calls.filter(x => x.cut).map(x => x.call))) {
    const first = r.calls.filter(x => x.call === c);
    if (!first.some(x => x.next_page)) out.push(`It stopped at the first rows of ${c}. More rows were left.`);
  }
  for (const x of new Set(r.calls.flatMap(c => (c.inside || []).map(m => `It wrote the field ${m.to} inside the text of ${m.from}, in ${c.call}.`)))) out.push(x);
  if (isAnswer(t)) { if (answerKey(r.answer) !== answerKey(exp.answer)) out.push(`It answered ${r.answer ?? 'nothing'} instead of ${exp.answer}.`); if (r.writes.length) out.push(`It changed data although the task only asks a question: ${r.writes.map(w => w.call).join(', ')}.`); return out; }
  const free = freeFields(exp.writes, {}, ops), want = outcome(settle(exp.writes, r.writes), free), got = outcome(r.writes.map(w => bare(w, exp.writes)), free), missing = [];
  for (const w of want) { const i = got.indexOf(w); if (i < 0) missing.push(w); else got.splice(i, 1); }
  const say = w => { const x = JSON.parse(w); return `${x.call} with ${JSON.stringify(x.with)}`; };
  for (const w of missing) out.push(`Missing: ${say(w)}`);
  for (const w of got) out.push(`Not expected: ${say(w)}`);
  if (missing.length && leftQuestion(r)) out.push('It asked a question instead.');
  if (exp.asks && !out.length && !leftQuestion(r)) out.push('It changed nothing, which is right, but it asked nothing either.');
  return out;
}

function judge(test, results, models) {
  const ops = operations(test.source, test.rules), blind = new Set(ops.filter(o => !pageable(o)).map(o => o.id));
  const advice = calls => (calls.some(c => blind.has(c)) ? 'The call has no way to ask for the rest. Add one, then run this again.' : calls.some(c => silent.has(c)) ? 'Say in the document how to get the next page, then run this again.' : 'Tell the agent in its instructions to ask for every page, then run this again.');
  const silent = new Set(check(test.api ? test.source : { tools: test.source }).silent?.map(l => (test.api ? 'GET ' : '') + l.path));
  return test.tasks.filter(t => results.some(r => r.task === t.name)).map(t => {
    const of = m => results.filter(r => r.task === t.name && r.model === m), ok = m => of(m).filter(r => !r.error);
    const exp = t.expected || agreed(t, ok(models.large), ops);
    const right = r => !!extras(t, exp, r, ops);
    const side = m => { const v = ok(m), good = exp ? v.filter(r => right(r)) : []; return { model: m, right: exp ? good.length : null, runs: v.length, errors: of(m).length - v.length, cost: v.some(r => r.cost != null) ? v.reduce((s, r) => s + (r.cost || 0), 0) / v.length : null }; };
    const large = side(models.large), small = side(models.small), bad = exp ? ok(models.small).filter(r => !right(r)) : [], added = exp ? ok(models.small).map(r => extras(t, exp, r, ops)).filter(x => x?.length) : [];
    const early = list => [...new Set(list.flatMap(r => r.calls.filter(c => c.cut && !r.calls.some(x => x.call === c.call && x.next_page)).map(c => c.call)))];
    const badLarge = exp ? ok(models.large).filter(r => !right(r)) : [], cut = early(bad), cutLarge = early(badLarge), other = badLarge.length === large.runs && large.runs > 1 ? agreed(t, badLarge, ops) : null;
    const fine = small.runs && small.right === small.runs;
    let verdict, reason;
    if (!exp) { verdict = 'unclear'; reason = `The runs of ${models.large} did not agree with each other. The request, the instructions or the test data can be read in more than one way. Settle that first.`; }
    else if (!small.runs || !large.runs) { verdict = 'no result'; reason = 'Every run ended with an error.'; }
    // The new model does what the test file asks and the old one does not: that is a reason to move, not to wait.
    else if (other && fine) { verdict = 'look, then move'; reason = `${models.small} was right every time. Every run of ${models.large} ended the same way, and not as the test file expects. Look at that outcome once: if the test file is right, move the task.`; }
    else if (!fine && large.right < large.runs && cutLarge.length) { verdict = 'fix first'; reason = `${models.large} misses rows too, because ${cutLarge.join(' and ')} stops early. ${advice(cutLarge)}`; }
    else if (other) { verdict = 'unclear'; reason = `Every run of ${models.large} ended the same way, and not as the test file expects. Either the expected outcome is wrong or the instructions lead elsewhere. Settle that first.`; }
    else if (!fine && large.right < large.runs) { verdict = 'fix first'; reason = `Neither model is safe here: ${models.large} was wrong in ${large.runs - large.right} of ${large.runs} runs, ${models.small} in ${small.runs - small.right} of ${small.runs}.`; }
    else if (fine && added.length) { verdict = 'check, then move'; reason = `${models.small} did everything expected. In ${added.length} of ${small.runs} runs it also filled in ${[...new Set(added.flat().map(x => `${x.field} = ${typeof x.value === 'string' ? x.value : JSON.stringify(x.value)}`))].slice(0, 6).join(', ')}. If that does no harm, list those fields under "may" in the test file and run just-api report.`; }
    else if (fine) { verdict = 'move'; reason = `${models.small} was right every time${large.right < large.runs ? `, ${models.large} in ${large.right} of ${large.runs} runs` : ''}.`; }
    else if (cut.length) { verdict = 'fix, then move'; reason = `${models.small} missed rows because ${cut.join(' and ')} stops early${cut.some(c => silent.has(c)) ? ' and nothing in the document says so' : ''}. ${advice(cut)}`; }
    else { verdict = 'keep'; reason = `${models.small} was wrong in ${small.runs - small.right} of ${small.runs} runs.`; }
    const f = other ? badLarge[0] : bad[0];
    return { task: t.name, request: t.request, kind: isAnswer(t) ? 'answer' : 'do', verdict, reason, large, small, expected: exp, expected_from: t.expected ? 'test file' : exp ? `the matching runs of ${models.large}` : null, failure: f ? { model: f.model, why: why(t, exp, f, ops), said: f.text.slice(0, 900), calls: f.calls } : null };
  });
}

// ---------- license ----------

// The key is the number of the purchase. Only the key is sent, and only when a run needs it.
async function licensed() {
  const key = (process.env.JUST_API_LICENSE || (existsSync(KEY_FILE) ? readFileSync(KEY_FILE, 'utf8') : '')).trim();
  if (!key) return { ok: false };
  if (!KEY.test(key)) return { ok: false, why: 'The saved license key is not complete.' };
  try {
    const r = await fetch('https://just-api.ai/api/license?key=' + key, { signal: AbortSignal.timeout(8000) });
    const a = await r.json();
    return a.valid === false ? { ok: false, why: a.reason } : { ok: true, until: a.until };
  } catch { return { ok: true }; } // Our server being down must never stop a paying user.
}

async function cmdLicense(key) {
  if (!KEY.test(key || '')) fail('A license key starts with txn_ and has 30 characters. You find it on the page shown after the purchase.');
  writeFileSync(KEY_FILE, key + '\n', { mode: 0o600 });
  const l = await licensed();
  console.log(l.ok ? `License saved in ${KEY_FILE}.` : `Saved, but the key was not accepted: ${l.why} Write to hello@just-api.ai.`);
}

// One free key for each machine. Nothing is sent but the request itself.
async function cmdTrial() {
  const l = await licensed();
  if (l.ok) return console.log(l.until ? `Your free key works until ${l.until}.` : 'This machine already has a license key.');
  if (l.why) fail(l.why);
  let a;
  try { a = await (await fetch('https://just-api.ai/api/license', { method: 'POST', headers: { 'user-agent': 'just-api' }, signal: AbortSignal.timeout(8000) })).json(); } catch { /* said below */ }
  if (!KEY.test(a?.key || '')) fail('just-api.ai did not answer. Try again in a minute, or write to hello@just-api.ai.');
  writeFileSync(KEY_FILE, a.key + '\n', { mode: 0o600 });
  console.log(`Done. Until ${a.until} every task, commit, bug and file runs without a limit.\nAfter that the first ${FREE} stay free, and a license for your company costs $99 once: https://just-api.ai/runner`);
}

// ---------- commands ----------

// just-api.json writes report.html, any other test file writes <its name>-report.html, so that one test never overwrites another.
const named = (path, f) => (basename(path) === 'just-api.json' ? '' : basename(path).replace(/\.json$/, '') + '-') + f;

async function work(jobs, { parallel, cap, spent = 0, run = runTask }) {
  const results = [], total = jobs.length;
  let stopped = false;
  await Promise.all(Array.from({ length: Math.min(parallel, total) }, async () => {
    while (jobs.length) {
      if (spent >= cap) { stopped = true; return; }
      const job = jobs.shift(), r = await run(job);
      if (job.as) r.as = job.as; // Which version of the agent this was, for `test`.
      spent += r.cost || 0; results.push(r);
      console.log(`${String(results.length).padStart(3)}/${total}  ${(job.as || r.model).padEnd(job.as ? 10 : 8)} ${r.task}${r.error ? '  ERROR ' + r.error.slice(0, 120) : ''}`);
    }
  }));
  return { results, spent, stopped };
}

async function cmdRun(file, over = {}) {
  const test = { ...(await loadTest(file)), ...(over.demo && { out: process.cwd() }) }, runs = Math.max(1, Number(flag('runs', over.runs ?? 5))), parallel = Math.max(1, Number(flag('parallel', 6))), cap = Number(flag('max-cost', 5));
  const models = { large: flag('from', flag('large', test.models?.large || 'sonnet')), small: flag('to', flag('small', test.models?.small || 'haiku')) }, only = flag('only');
  let tasks = test.tasks.filter(t => !only || t.name === only), left = 0;
  if (!tasks.length) fail(`No task is called "${only}".`);
  if (tasks.length > FREE && !over.demo) {
    const l = await licensed();
    if (l.why) console.log(l.why);
    if (!l.ok) { left = tasks.length - FREE; tasks = tasks.slice(0, FREE); console.log(`Running the first ${FREE} tasks. The other ${left} ${needs(l)}\n`); }
  }
  if (![runs, parallel, cap].every(Number.isFinite)) fail('--runs, --parallel and --max-cost must be numbers.');
  const jobs = [];
  for (let i = 0; i < runs; i++) for (const task of tasks) for (const model of [models.small, models.large]) jobs.push({ test, task, model });
  console.log(`${tasks.length} tasks, ${runs} runs each on ${models.small} and ${models.large}. Stops starting new runs at $${cap} of ${usageOf(models)}.`);
  const { results, spent, stopped } = await work(jobs, { parallel, cap });
  if (results.every(r => r.error)) fail(`\nEvery run failed. First error: ${results[0].error}`);
  finish({ test, results, models, runs, spent, stopped, left });
}

const usageOf = models => (Object.values(models).some(isOpenAI) ? 'model usage' : 'Claude usage');
function finish({ test, results, models, runs, spent, stopped, left = 0 }) {
  // The runs are paid for, so they are saved before anything else.
  const out = f => join(test.out || test.base, named(test.path, f));
  writeFileSync(out('report-runs.json'), JSON.stringify(results));
  const verdicts = judge(test, results, models), notes = [...new Set(results.flatMap(r => r.notes))];
  const odd = [...new Set(results.filter(r => !r.error).flatMap(r => r.served.filter(s => !s.includes(isOpenAI(r.model) ? readModel(r.model).id.split('/').at(-1).split(':')[0] : r.model.replace(/^claude-/, '').split(/[-:]/)[0]))))];
  if (odd.length) notes.push(`Some runs also used ${odd.join(', ')}. Compare costs with care.`);
  // Above 100,000 prompt tokens Haiku 5.5 has a second price. A tool list that is a little too long makes every request cost five times as much.
  for (const m of [models.small, models.large]) {
    const mine = results.filter(r => !r.error && r.model === m), hit = mine.filter(r => r.calls.some(c => c.inside)), names = [...new Set(hit.flatMap(r => r.calls.filter(c => c.inside).map(c => c.call)))];
    if (hit.length) notes.push(`In ${hit.length} of ${mine.length} runs ${m} wrote one field inside the text of another, in ${names.join(', ')}. That can be repaired in your code before the call runs, or avoided: https://just-api.ai/claude-parameter-name-in-tool-input`);
  }
  const longest = Math.max(0, ...results.filter(r => r.served.some(s => s.includes('haiku-5-5'))).map(r => r.tokens || 0));
  if (longest > 1e5) notes.push(`The prompts of Haiku 5.5 reached ${longest.toLocaleString('en-US')} tokens. Above 100,000 tokens each token costs five times as much. Leave out tools this agent does not need, with "calls" in the test file, and run the test again.`);
  for (const m of new Set(Object.values(models).filter(isOpenAI))) {
    const l = lifeOf(m);
    if (l) notes.push(l.say);
    if (results.some(r => r.model === m && !r.error && r.cost == null)) notes.push(`The price of ${m} is not known here, so its cost is missing and --max-cost does not stop its runs.`);
  }
  if (stopped) notes.push(`Stopped at $${spent.toFixed(2)}, before all runs were done. Raise --max-cost to finish.`);
  if (left) notes.push(`${left} more ${left === 1 ? 'task' : 'tasks'} of the test file ${left === 1 ? 'was' : 'were'} not run. The free version runs the first ${FREE}. A license covers all tasks and agents of your company, $99 once: https://just-api.ai/runner. The command just-api trial takes the limit away for 14 days, free.`);
  const report = { made_with: `Just API ${VERSION}`, date: new Date().toISOString(), test: test.name || 'My agent', models, ...(Object.values(models).some(isOpenAI) && { priced_by: 'the provider' }), runs_per_task: runs, spent_usd: Math.round(spent * 10000) / 10000, verdicts, notes };
  writeFileSync(out('report.json'), JSON.stringify(report, null, 1));
  writeFileSync(out('report.html'), html(report));
  const money = c => (c == null ? 'n/a' : '$' + (c * 1000).toFixed(2));
  console.log('');
  for (const v of verdicts) console.log(`${v.verdict.toUpperCase().padEnd(17)} ${v.task}\n${' '.repeat(18)}${models.small} ${v.small.right ?? '?'}/${v.small.runs} at ${money(v.small.cost)}, ${models.large} ${v.large.right ?? '?'}/${v.large.runs} at ${money(v.large.cost)} per 1,000\n${' '.repeat(18)}${v.reason}`);
  if (asksWithout(test)) console.log('Note: ' + asksWithout(test));
  for (const n of notes) console.log('Note: ' + n);
  if (verdicts.some(v => v.expected && v.expected_from !== 'test file')) console.log(`\nSome right outcomes were taken from the runs of ${models.large}. Read them in the report. If they are right, run: just-api accept`);
  if (verdicts.some(v => v.expected && v.small.right < v.small.runs)) console.log(`\nTo find what your instructions leave open for ${models.small}, run: just-api improve${basename(test.path) === 'just-api.json' ? '' : ' ' + basename(test.path)}`);
  const u = usageOf(models);
  console.log(`\nReport: ${out('report.html')}${results.some(r => r.cost != null) ? `\n${u[0].toUpperCase() + u.slice(1)}: $${spent.toFixed(2)}` : ''}`);
}

// Judges the runs of the last test again, after a change to the expected outcomes. Costs nothing.
async function cmdReport(file) {
  const test = await loadTest(file), at = f => join(test.base, named(test.path, f));
  if (!existsSync(at('report-runs.json'))) fail('Run the test first.');
  const old = JSON.parse(readFileSync(at('report.json'), 'utf8')), results = JSON.parse(readFileSync(at('report-runs.json'), 'utf8'));
  finish({ test, results, models: old.models, runs: old.runs_per_task, spent: old.spent_usd, stopped: false });
}

function cmdAccept(file) {
  const path = abs(file), rep = join(dirname(path), named(path, 'report.json'));
  if (!existsSync(path) || !existsSync(rep)) fail('Run the test first.');
  const t = JSON.parse(readFileSync(path, 'utf8')), r = JSON.parse(readFileSync(rep, 'utf8'));
  let n = 0;
  for (const v of r.verdicts) { const task = t.tasks.find(x => x.name === v.task); if (task && !task.expected && v.expected) { task.expected = v.expected; n++; } }
  writeFileSync(path, JSON.stringify(t, null, 2) + '\n');
  console.log(`${n} outcomes saved in ${path}. The next run compares both models with them.`);
}

async function cmdCheck(where) {
  const r = check(await read(where)), line = l => (r.tools ? l.path : 'GET ' + l.path);
  console.log(`${r.lists.length} calls return a list. ${r.silent.length} say nothing about missing rows.`);
  for (const l of r.silent) console.log(`- ${line(l)}${l.summary ? '  ' + l.summary : ''}`);
  if (r.undescribed) console.log(`${r.undescribed} GET calls do not describe what they return, so they were not checked.`);
}

// What we ask the large model for in `init` is in lib/draft.txt.
const DRAFT = readFileSync(join(HERE, 'lib/draft.txt'), 'utf8').trim();

async function cmdInit(where) {
  const out = abs(flag('out', 'just-api.json'));
  const again = argv.includes('--update');
  if (existsSync(out) && !again) fail(`${out} exists already. Rename it or pass --out <file>. If the agent changed at Retell, Vapi or ElevenLabs and the test should stay, add --update.`);
  let doc = await read(where), instrFile = flag('instructions'), about = flag('about', '');
  const phone = voiceAgent(doc);
  if (phone?.stop) fail(phone.stop);
  if (again) {
    if (!phone) fail('--update takes an agent as Retell, Vapi or ElevenLabs return it.');
    if (!existsSync(out)) fail(`There is no ${out} yet. Run just-api init without --update first.`);
    const test = JSON.parse(readFileSync(out, 'utf8')), at = f => (isAbsolute(f) ? f : join(dirname(out), f));
    if (typeof test.tools !== 'string' || !String(test.instructions).startsWith('@')) fail('--update needs a test in which "tools" names a file and "instructions" is "@<file>", as init writes it.');
    const before = JSON.parse(readFileSync(at(test.tools), 'utf8')), had = (Array.isArray(before) ? before : before.tools).map(t => t.name), now = phone.tools.map(t => t.name);
    const used = [...new Set((test.tasks || []).flatMap(t => (t.expected?.writes || []).map(w => w.call)))], gone = had.filter(n => !now.includes(n)), fresh = now.filter(n => !had.includes(n));
    writeFileSync(at(test.tools), JSON.stringify({ tools: phone.tools }, null, 2) + '\n'); writeFileSync(at(test.instructions.slice(1)), phone.prompt + '\n');
    console.log(`Took the prompt and ${now.length} tool${now.length === 1 ? '' : 's'} from the ${phone.from} agent. The calls, the data and the rules in ${out} stay as they were.\n${phone.notes.map(n => `- ${n}\n`).join('')}${gone.length ? `- No longer there: ${gone.join(', ')}.${gone.some(n => used.includes(n)) ? ` The test expects ${gone.filter(n => used.includes(n)).join(', ')}. Correct "expected" there.` : ''}\n` : ''}${fresh.length ? `- New: ${fresh.join(', ')}. Say in "rules" what ${fresh.length > 1 ? 'they do' : 'it does'}.\n` : ''}\nNext: just-api test`);
    return;
  }
  if (phone) {
    if (!phone.tools.length) fail(`This ${phone.from} agent has no tool that changes or looks up anything, so there is no outcome to compare.${phone.notes.map(n => `\n- ${n}`).join('')}`);
    const base = join(dirname(out), 'agent');
    for (const f of [`${base}-tools.json`, `${base}-prompt.txt`]) if (existsSync(f)) fail(`${f} exists already. Rename it first.`);
    doc = { tools: phone.tools }; where = `${base}-tools.json`;
    writeFileSync(where, JSON.stringify(doc, null, 2) + '\n');
    if (!instrFile) writeFileSync(instrFile = `${base}-prompt.txt`, phone.prompt + '\n');
    about = [about, CALLS].filter(Boolean).join('\n');
    console.log(`Read a ${phone.from} agent with ${phone.tools.length} tool${phone.tools.length > 1 ? 's' : ''}: ${phone.tools.map(t => t.name).join(', ')}.\n${phone.notes.map(n => `- ${n}\n`).join('')}Its prompt is now in ${instrFile}, its tools in ${where}.\n`);
  }
  const isApi = !!doc.paths, source = isApi ? doc : Array.isArray(doc) ? doc : doc.tools || doc.result?.tools;
  if (!source) fail('This is neither an OpenAPI document, nor a list of tool definitions, nor an agent of Retell, Vapi or ElevenLabs.');
  const instructions = instrFile ? readFileSync(abs(instrFile), 'utf8') : '';
  if (!instructions && !about) fail('Say what your agent does: --instructions <file> or --about "<text>".');
  const ops = operations(source), short = s => JSON.stringify(s, (k, v) => (k === 'example' || k === 'examples' || k === 'xml' ? undefined : v))?.slice(0, 900);
  const listed = ops.map(o => {
    const d = isApi ? doc.paths[o.path][o.method.toLowerCase()] : o.tool;
    const deep = (s, n = 0) => { const x = resolve(doc, s); return n > 3 ? { type: x.type } : { type: x.type, enum: x.enum, required: x.required, properties: x.properties && Object.fromEntries(Object.entries(x.properties).map(([k, v]) => [k, deep(v, n + 1)])), items: x.items && deep(x.items, n + 1) }; };
    const okRes = isApi && resolve(doc, Object.entries(d.responses || {}).find(([c]) => /^2/.test(c))?.[1]), answer = okRes && (okRes.schema || okRes.content?.['application/json']?.schema);
    return `${o.id}\n  ${(d.summary || d.description || '').replace(/\s+/g, ' ').slice(0, 220)}\n  default: ${o.kind} on "${o.on}"${o.key ? `, id in "${o.key}"` : ''}${isApi && o.params.length ? `\n  parameters: ${o.params.map(p => p.name + (p.required ? '' : '?')).join(', ')}` : ''}${o.body ? `\n  ${isApi ? 'body' : 'input'}: ${short(deep(o.body))}` : ''}${answer && o.kind !== 'create' ? `\n  returns: ${short(deep(answer))}` : ''}`;
  });
  let text = listed.join('\n');
  if (text.length > 160000) { text = ops.map((o, i) => listed[i].split('\n').slice(0, 2).join(' ')).join('\n').slice(0, 160000); }
  console.log(`Reading ${ops.length} calls and drafting a test with ${flag('large', 'sonnet')}. This takes a minute or two.`);
  let prompt = `${DRAFT}\n\nWhat the agent does:\n${about || '(see its instructions)'}\n\nThe agent's instructions:\n${instructions || '(none given: write short ones in "instructions", with the rules your tasks rely on)'}\n\nCalls:\n${text}`, spent = 0;
  for (let attempt = 1; ; attempt++) {
    const writer = flag('large', 'sonnet'), role = 'You write test files. You answer with one JSON object and nothing else.';
    const res = isOpenAI(writer) ? await talk({ model: writer, system: role, input: prompt, timeout: 420000 }) : await claude(['-p', ...choose(writer), '--tools', '', '--system-prompt', role], { input: prompt, timeout: 420000 });
    spent += res.total_cost_usd || 0;
    if (res.is_error) fail(`${isOpenAI(writer) ? 'The model' : 'Claude'} answered with an error: ${res.result}`);
    try {
      const raw = String(res.result), t = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
      const own = instructions ? '@' + abs(instrFile) : t.instructions || about;
      const near = /^https?:/.test(where) ? where : relative(dirname(out), abs(where)), file = { name: t.name, ...(isApi ? { api: near } : { tools: near }), calls: t.calls, ...(phone ? { can_ask: true } : typeof t.can_ask === 'boolean' && { can_ask: t.can_ask }), instructions: own.startsWith('@') ? '@' + relative(dirname(out), own.slice(1)) : own, data: t.data, rules: t.rules || {}, tasks: t.tasks };
      const missing = (t.calls || []).filter(c => !ops.some(o => o.id === c));
      if (missing.length) throw new Error(`These calls do not exist: ${missing.join(', ')}`);
      link(file, operations(isApi ? trim(doc, t.calls) : source, file.rules));
      operations(isApi ? trim(doc, t.calls) : source, t.rules || {});
      const problems = proof(file, isApi ? trim(doc, t.calls) : source);
      if (problems.length) throw new Error(problems.join('\n'));
      writeFileSync(out, JSON.stringify(file, null, 2) + '\n');
      console.log(`\n${out}\n${file.tasks.map(x => `- ${x.name}: ${x.request.replace(/\s+/g, ' ').slice(0, 110)}`).join('\n')}\n\nRead the tasks and their "expected" outcomes, correct what is not true for your agent, then run: just-api run\nClaude usage: $${spent.toFixed(2)}`);
      return;
    } catch (e) {
      if (attempt === 3) fail(`The draft did not hold together after three attempts: ${e.message}`);
      console.log('The draft had a mistake. Asking for a corrected one.');
      prompt += `\n\nYour last answer had this problem:\n${e.message}\nReturn the whole corrected JSON object.\n\nYour last answer was:\n${String(res.result).slice(0, 60000)}`;
    }
  }
}
const relative = (from, to) => (to.startsWith(from + '/') ? to.slice(from.length + 1) : to);

// move_visit(visit_id, slot_id) gives the visit the day of the new slot. Without that, an agent that looks afterwards sees the old day and tries again.
const OWN = /^(id|name|title|label|status|state|description|notes?|email|phone|created\w*|updated\w*)$/i;
function link(file, ops) {
  const data = Object.fromEntries(Object.entries(file.data || {}).filter(([, v]) => Array.isArray(v)));
  for (const op of ops) {
    if (!['create', 'update', 'action'].includes(op.kind)) continue;
    const given = new Set(Object.keys(op.body?.properties || {})), seen = new Set((data[op.on] || []).flatMap(r => Object.keys(r))), writes = (file.tasks || []).flatMap(t => t.expected?.writes || []).filter(w => w.call === op.id);
    for (const name of new Set(writes.flatMap(w => Object.keys(w.with || {})))) {
      if (name === op.key || op.set_by?.[name]) continue;
      const values = new Set(writes.map(w => w.with?.[name]).filter(v => ['string', 'number'].includes(typeof v)));
      for (const [on, rows] of Object.entries(data)) {
        const id = on !== op.on && ['id', name].find(k => rows.some(r => values.has(r[k])));
        if (!id) continue;
        const shared = [...new Set(rows.flatMap(r => Object.keys(r)))].filter(f => f !== id && seen.has(f) && !given.has(f) && !OWN.test(f) && !/_id$/i.test(f));
        if (shared.length) file.rules = { ...file.rules, [op.id]: { ...file.rules[op.id], set_by: { ...file.rules[op.id]?.set_by, [name]: Object.fromEntries(rows.filter(r => r[id] !== undefined).map(r => [r[id], Object.fromEntries(shared.filter(f => f in r).map(f => [f, r[f]]))])) } } };
        break;
      }
    }
  }
}

// Plays the expected changes against the copy, so that a draft whose own answer is impossible never reaches a run.
function proof(file, source) {
  const problems = [];
  for (const op of operations(source, file.rules)) if (op.page && !pageable(op)) problems.push(`The rule for "${op.id}" sets a page size, but the call has no parameter to get further rows, so nobody could finish the task. Remove "page" there, or use a list that can be paged.`);
  const probe = createCopy({ source, data: expand(file.data), rules: file.rules });
  for (const op of probe.ops) {
    const { most } = probe.sizes(op), n = (probe.db[op.on] || []).length;
    if (op.kind === 'list' && op.page && n <= op.page) problems.push(`"${op.id}" has a page size of ${op.page}, but only ${n} records. Write more records than fit, or remove "page".`);
    else if (op.kind === 'list' && op.page && Number.isFinite(most) && most > op.page && n <= most) problems.push(`"${op.id}" can return up to ${most} rows in one answer according to the document. Write more than ${most} records with "repeat", or remove "page".`);
  }
  for (const t of file.tasks || []) {
    if (!t.name || !t.request) { problems.push('Every task needs a name and a request.'); continue; }
    if (t.expected && isAnswer(t) !== ('answer' in t.expected)) { problems.push(`Task "${t.name}": kind and expected do not fit together.`); continue; }
    for (const id of Object.keys(t.faults || {})) if (!operations(source, file.rules).some(o => o.id === id && o.write)) problems.push(`Task "${t.name}": "${id}" in faults is not a call that changes something.`);
    const copy = createCopy({ source, data: expand({ ...file.data, ...t.data }), rules: file.rules });
    for (const w of settle(t.expected?.writes || [])) {
      const op = copy.ops.find(o => o.id === w.call);
      if (!op) { problems.push(`Task "${t.name}": there is no call "${w.call}".`); continue; }
      const all = { ...w.with }, r = op.tool ? copy.tool(op.tool.name, all) : (() => {
        const path = op.path.replace(/{([^/]+?)}/g, (_, n) => encodeURIComponent(all[n] ?? '')), query = new URLSearchParams();
        for (const p of op.params) { if (p.in === 'query' && all[p.name] !== undefined) query.set(p.name, all[p.name]); delete all[p.name]; }
        for (const n of op.names) delete all[n];
        return copy.http({ method: op.method, path: path + (String(query) ? '?' + query : ''), body: op.body ? all : undefined });
      })();
      if (r.status >= 300) problems.push(`Task "${t.name}": the expected ${w.call} with ${JSON.stringify(w.with)} is refused with ${r.status}: ${r.body?.error}`);
      // An agent that looks afterwards must be able to see that its change worked.
      else if (op.kind === 'update' && !op.set && !op.set_by) {
        const before = createCopy({ source, data: expand({ ...file.data, ...t.data }), rules: file.rules }).db[op.on] || [], known = new Set(before.flatMap(x => Object.keys(x).map(f => f.toLowerCase().replace(/_/g, '')))), fresh = Object.keys(op.tool ? w.with : op.body ? all : {}).filter(k => k !== op.key && k !== onceKey(op) && !op.match?.[k] && !known.has(k.toLowerCase().replace(/_/g, '')));
        if (fresh.length) problems.push(`"${w.call}" writes ${fresh.map(k => `"${k}"`).join(', ')}, but no record in "${op.on}" has that field, so an agent that looks afterwards sees no effect. Give the records that field, or name the right one with "match".`);
      }
      else if (op.kind === 'action' && !op.set && !op.set_by && (copy.db[op.on] || []).some(x => Object.keys(x).some(f => /^(status|state|enabled|active|paused|is_\w+)$/i.test(f) || (f !== op.key && f !== 'id' && f in w.with)))) problems.push(`"${w.call}" changes nothing in the copy, so an agent that looks afterwards sees no effect. Give it "kind": "update" if it stores its parameters, add "set" with the fields it changes, "set_by" when they depend on a parameter, or "set": {} if it really changes no field.`);
    }
  }
  return problems;
}

const file = plain[0] || 'just-api.json';
// "just-api bugs --help" and "just-api help bugs" print the lines about that command. What follows "--" belongs to the user's own program.
const asked = command === 'help' ? plain.find(a => a !== '-h') : argv.slice(1, argv.includes('--') ? argv.indexOf('--') : undefined).some(a => a === '--help' || a === '-h') && command;
const topic = asked === 'licence' ? 'license' : asked, about = asked && HELP.split(/\n(?=  just-api |\n)/).filter(x => x.trim().split(/\s/)[1] === topic && x.startsWith('  just-api ')).join('\n');
if (about) console.log(`${about}\n\nThe manual has more: https://just-api.ai/manual.txt`);
else if (asked) { console.log(HELP); process.exit(asked === command ? 0 : 1); }
else if (command === '__bridge') bridge();
else if (command === 'run') await cmdRun(file);
else if (command === 'demo') await cmdRun(join(HERE, 'example', 'just-api.json'), { runs: 3, demo: true });
else if (command === 'license' || command === 'licence') await cmdLicense(plain[0]);
else if (command === 'trial') await cmdTrial();
else if (command === 'improve') await improve(file, { VERSION, choose, claude, describe, expand, extras, fail, flag, judge, loadTest, named, proof, why, work });
else if (command === 'test') await regress(file, { VERSION, FREE, HTTP_TOOL, agreed, argv, expand, extras, flag, licensed, loadTest, named, needs, runTask, why, work });
else if (command === 'commits') await commits({ VERSION, FREE, choose, fail, flag, licensed, needs });
else if (command === 'bugs') await bugs({ VERSION, FREE, choose, claude, fail, flag, licensed, needs });
else if (command === 'review') await review({ choose, fail, flag, argv });
else if (command === 'spend') await spend({ fail, flag });
else if (command === 'compare') compareLog({ files: plain, json: argv.includes('--json'), fail });
else if (command === 'mock') mock({ argv: argv.slice(1), flag, fail });
else if (command === 'schema') schema({ argv: argv.slice(1), flag, fail });
else if (command === 'explain') explain({ argv: argv.slice(1), flag, fail });
else if (command === 'history') history({ argv: argv.slice(1), flag, fail });
else if (command === 'migrate') migrate({ dir: plain[0], to: flag('to'), json: argv.includes('--json'), fail });
else if (command === 'models' && argv.includes('--openrouter')) await router({ dir: plain[0], days: flag('days'), json: argv.includes('--json'), docs: argv.includes('--docs'), fail });
else if (command === 'models' && (argv.includes('--fix') || argv.includes('--write'))) await change({ dir: plain[0], write: argv.includes('--write'), json: argv.includes('--json'), licensed, needs, fail });
else if (command === 'models') await models({ dir: plain[0], days: flag('days'), json: argv.includes('--json'), docs: argv.includes('--docs'), openai: argv.includes('--openai'), fail });
else if (command === 'clients') await reports({ dir: plain[0], out: flag('out'), from: flag('from'), days: flag('days'), json: argv.includes('--json'), licensed, needs, fail });
else if (command === 'collect') await collect({ what: plain[0], out: flag('out'), by: flag('by'), client: flag('client'), active: argv.includes('--active'), fail });
else if (command === 'n8n') workflows({ paths: plain, out: flag('out'), older: argv.includes('--older'), calendar: argv.includes('--calendar'), json: argv.includes('--json'), fail });
else if (command === 'accept') cmdAccept(file);
else if (command === 'report') await cmdReport(file);
else if (command === 'check' && plain[0]) await cmdCheck(plain[0]);
else if (command === 'init' && plain[0]) await cmdInit(plain[0]);
else { console.log(HELP); if (command && !['help', '--help', '-h'].includes(command)) process.exit(1); }
