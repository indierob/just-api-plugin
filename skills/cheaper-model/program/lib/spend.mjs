// `just-api spend`: what each kind of work in Claude Code cost on this machine, and what its subagents would cost on Haiku 5.5.
// Reads the transcripts that Claude Code keeps on this machine. Calls no model, sends nothing, prints no text from them.
import { createReadStream, existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';

// Anthropic's list prices of 26 December 2026, per million tokens: input, output, and what a cache read costs as a share of the input price.
// A cache write costs 1.25 times the input price, or twice as much if it is kept for an hour.
const PRICES = {
  'fable-5-2': [8, 40, .025], 'fable-5-1': [10, 50, .025], 'fable-5': [10, 50, .1], 'mythos-5-2': [8, 40, .025], 'mythos-5-1': [10, 50, .025], 'mythos-5': [10, 50, .1],
  'opus-5-6': [4, 20, .05], 'opus-5-5': [4, 20, .05], 'opus-5': [5, 25, .1], 'opus-4-8': [5, 25, .1], 'opus-4-7': [5, 25, .1], 'opus-4-6': [5, 25, .1], 'opus-4-5': [5, 25, .1], 'opus-4-1': [15, 75, .1], 'opus-4': [15, 75, .1],
  'sonnet-5-6': [2, 10, .05], 'sonnet-5-5': [2, 10, .05], 'sonnet-5': [2, 10, .1], 'sonnet-4-6': [3, 15, .1], 'sonnet-4-5': [3, 15, .1], 'sonnet-4': [3, 15, .1],
  'haiku-5-5': [.1, .5, .1], 'haiku-4-5': [1, 5, .1],
};
const LONG = 200000; // Tool results had 2.3 characters per token in our own transcripts (median of 273).
export const modelName = id => { const m = /(fable|mythos|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(id || ''); return m ? m[1] + '-' + m[2] + (m[3] ? '-' + m[3] : '') : null; };
const title = m => m.replace(/^\w/, c => c.toUpperCase()).replace(/-(\d+)(?:-(\d+))?$/, (x, a, b) => ' ' + a + (b ? '.' + b : ''));

// The tokens of one request, as Claude Code writes them down.
export function tokens(u) {
  const c = u.cache_creation, written = u.cache_creation_input_tokens || 0, hour = c?.ephemeral_1h_input_tokens || 0;
  const t = { fresh: u.input_tokens || 0, short: c ? Math.max(0, written - hour) : written, hour, read: u.cache_read_input_tokens || 0, out: u.output_tokens || 0, searches: u.server_tool_use?.web_search_requests || 0, fast: u.speed === 'fast', us: u.inference_geo === 'us' };
  return { ...t, prompt: t.fresh + t.short + t.hour + t.read };
}
// Dollars for one request, or null if we do not know the price. `rate` has the price of a single token of each kind.
export function rate(model, t) {
  const p = PRICES[model]; if (!p) return null;
  const k = (model === 'haiku-5-5' && t.prompt > 1e5 ? 5 : 1) * (t.fast && !/haiku|sonnet/.test(model) ? 2 : 1) * (t.us ? 1.1 : 1) / 1e6;
  return { fresh: p[0] * k, short: p[0] * 1.25 * k, hour: p[0] * 2 * k, read: p[0] * p[2] * k, out: p[1] * k };
}
export function price(model, t) {
  const r = rate(model, t);
  return r && t.fresh * r.fresh + t.short * r.short + t.hour * r.hour + t.read * r.read + t.out * r.out + t.searches * .01;
}

const files = dir => existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.jsonl') ? [join(dir, e.name)] : []) : [];
const size = c => typeof c === 'string' ? c.length : Array.isArray(c) ? c.reduce((n, x) => n + (typeof x?.text === 'string' ? x.text.length : 0), 0) : 0;
const kindOf = path => {
  if (!/[\\/]subagents[\\/]/.test(path)) return null;
  try { return JSON.parse(readFileSync(path.replace(/\.jsonl$/, '.meta.json'), 'utf8')).agentType || 'other subagent'; } catch { return 'other subagent'; }
};

// One conversation: its requests in order, and the size of every tool result between them.
async function conversation(path, since) {
  const byId = new Map(), names = new Map(), steps = [];
  for await (const line of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) {
    if (!line.includes('"message"')) continue;
    let d; try { d = JSON.parse(line); } catch { continue; }
    const m = d.message, at = Date.parse(d.timestamp);
    if (!m || at < since) continue;
    if (d.type === 'assistant' && m.usage) {
      for (const c of Array.isArray(m.content) ? m.content : []) if (c.type === 'tool_use') names.set(c.id, c.name);
      const id = (m.id || d.uuid) + ':' + (d.requestId || ''), old = byId.get(id);
      if (old) { if ((m.usage.output_tokens || 0) > old.t.out) old.t = tokens(m.usage); continue; }
      const model = modelName(m.model); if (!model) continue;
      const step = { id, at, model, t: tokens(m.usage) }; byId.set(id, step); steps.push(step);
    } else if (d.type === 'user' && Array.isArray(m.content)) {
      for (const c of m.content) if (c.type === 'tool_result') steps.push({ tool: names.get(c.tool_use_id) || 'other', chars: size(c.content) });
    }
  }
  return steps;
}

export async function read(folder, { days = 30, now = Date.now() } = {}) {
  const since = now - days * 864e5, seen = new Set(), kinds = new Map(), unknown = new Set(), carried = new Map();
  const out = { days, sessions: 0, requests: 0, usd: 0, main: { requests: 0, usd: 0, long: 0, again: 0, times: 0 } };
  for (const path of files(join(folder, 'projects'))) {
    const kind = kindOf(path), steps = await conversation(path, since);
    // A resumed session repeats earlier requests in a new file. They were paid once.
    const mine = steps.filter(s => s.tool || !seen.has(s.id)); mine.forEach(s => s.id && seen.add(s.id));
    if (!mine.some(s => s.id)) continue;
    if (!kind) out.sessions++;
    let last = null, held = [];
    const used = new Set();
    for (const s of mine) {
      if (s.tool) { held.push({ ...s, fresh: true }); continue; }
      const usd = price(s.model, s.t);
      if (usd === null) { unknown.add(s.model); continue; }
      const r = rate(s.model, s.t); out.requests++; out.usd += usd;
      const key = (kind || '') + '|' + s.model, k = kinds.get(key) || { kind, model: s.model, runs: 0, requests: 0, usd: 0, haiku: 0 };
      if (!used.has(key)) { used.add(key); k.runs++; }
      k.requests++; k.usd += usd; k.haiku += price('haiku-5-5', s.t); kinds.set(key, k);
      if (kind) continue;
      out.main.requests++; out.main.usd += usd;
      if (s.t.prompt > LONG) out.main.long += usd;
      // A much shorter prompt than before means that the conversation was cleared or summarized. What it carried is gone.
      if (last && s.t.prompt < last.t.prompt * .6) held = held.filter(h => h.fresh);
      // The same prompt as before, but most of it had to be written to the cache again.
      else if (last && last.t.prompt > 20000 && s.t.read < last.t.prompt * .5) { const n = Math.min(last.t.prompt, s.t.prompt) - s.t.read; out.main.times++; out.main.again += n * ((s.t.hour ? r.hour : r.short) - r.read); }
      for (const h of held) {
        const c = carried.get(h.tool) || { tool: h.tool, results: 0, usd: 0 };
        if (h.fresh) c.results++;
        c.usd += h.chars / 2.3 * (h.fresh ? (s.t.hour ? r.hour : r.short) : r.read); h.fresh = false; carried.set(h.tool, c);
      }
      last = s;
    }
  }
  return { ...out, kinds: [...kinds.values()].sort((a, b) => b.usd - a.usd), carried: [...carried.values()].sort((a, b) => b.usd - a.usd), unknown: [...unknown] };
}

const usd = n => '$' + (n && n < .995 ? n.toFixed(n < .0095 ? 4 : 2) : n >= 1000 ? Math.round(n).toLocaleString('en-US') : n.toFixed(2));
const pct = (a, b) => a && a / b < .005 ? '<1%' : Math.round(a / b * 100) + '%';
const plural = (n, w) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;
const table = (rows, left = '  ') => { const w = rows[0].map((x, i) => Math.max(...rows.map(r => String(r[i]).length))); return rows.map(r => left + r.map((c, i) => i ? String(c).padStart(w[i]) : String(c).padEnd(w[i])).join('  ')).join('\n'); };
// Lines of at most 78 characters, so that nothing breaks in a narrow terminal.
const wrap = (t, first = '', next = first) => {
  const L = [first];
  for (const x of t.split(' ')) { const line = L.at(-1), started = line !== (L.length > 1 ? next : first); if (started && (line + ' ' + x).length > 78) L.push(next + x); else L[L.length - 1] = line + (started ? ' ' : '') + x; }
  return L.join('\n');
};

export function text(r) {
  const L = [], agents = r.kinds.filter(k => k.kind), big = agents.filter(k => k.model !== 'haiku-5-5'), m = r.main, note = t => L.push(wrap(t, '- ', '  '));
  L.push(`Claude Code on this machine, last ${r.days} days`, `${plural(r.sessions, 'session')}, ${plural(r.requests, 'request')}, ${usd(r.usd)} at API prices`, '', wrap('On a subscription you do not pay this amount, but the same work counts towards your limits.'), '');
  L.push(table([['Who did the work', 'Runs', 'Requests', 'Cost', 'Share', 'On Haiku 5.5'], ...r.kinds.map(k => [`${(k.kind || 'Main conversation').slice(0, 24)}, ${title(k.model)}`, k.runs, k.requests.toLocaleString('en-US'), usd(k.usd), pct(k.usd, r.usd), k.kind && k.model !== 'haiku-5-5' ? usd(k.haiku) : '-'])], ''), '', 'The last column is the same number of tokens at the price of Haiku 5.5.', '');
  if (m.usd) {
    L.push(`Why the main conversation cost ${usd(m.usd)}`);
    if (m.long > m.usd * .05) note(`${pct(m.long, m.usd)} went to requests with more than ${LONG.toLocaleString('en-US')} tokens of history. /clear between two jobs, or /compact, makes them shorter.`);
    if (m.again > m.usd * .02) note(`${plural(m.times, 'time')} most of the history had to be written to the cache again, usually after a break. Extra cost: about ${usd(m.again)}.`);
    const top = r.carried.filter(c => c.usd > m.usd * .02).slice(0, 5);
    if (top.length) { note('Results of tools stay in the history and are sent again with each request. About this much went to:'); L.push(table(top.map(c => [c.tool.slice(0, 40), plural(c.results, 'result'), usd(c.usd)]), '    ')); }
    L.push('');
  }
  L.push('What you can do');
  const spent = big.reduce((n, k) => n + k.usd, 0), small = big.reduce((n, k) => n + k.haiku, 0);
  if (spent > .005) note(`Your subagents on larger models cost ${usd(spent)}. The same tokens on Haiku 5.5: ${usd(small)}.`);
  else if (!agents.length) note('No subagent worked for you. A subagent that searches or runs the tests on Haiku 5.5 gives back a short answer, and its long results never enter the main conversation.');
  else note('Your subagents already run on Haiku 5.5.');
  if (big.some(k => k.kind === 'Explore')) note('Explore found the right answer in 48 of 48 searches on Haiku 5.5: https://just-api.ai/claude-code-explore-haiku-5-5');
  if (spent > .005 || !agents.length) note('In our test of 28 coding jobs for subagents, Haiku 5.5 was right 136 of 140 times, Sonnet 5.6 83 of 84. The seven subagents are free: https://just-api.ai/claude-code-subagents-haiku-5-5');
  note('To see whether a cheaper model can write your code too, let it make your last commits again: just-api commits');
  if (r.unknown.length) L.push('', wrap(`Left out, because this version does not know the price: ${r.unknown.join(', ')}`));
  return L.join('\n');
}

export async function spend({ fail, flag }) {
  const days = Number(flag('days', 30)), folder = flag('folder', process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'));
  if (!(days > 0)) fail('--days must be a number.');
  const r = await read(folder, { days });
  if (!r.requests) fail(`No Claude Code requests of the last ${days} days in ${join(folder, 'projects')}. Claude Code keeps its transcripts for 30 days, unless you changed that. Another folder: --folder <path>`);
  console.log(process.argv.includes('--json') ? JSON.stringify(r, null, 1) : text(r));
}
