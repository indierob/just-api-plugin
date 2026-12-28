// `just-api spend`: what each kind of work in Claude Code cost on this machine, and what its subagents would cost on Haiku 5.5.
// Reads the transcripts that Claude Code keeps on this machine. Calls no model, sends nothing, prints no text from them.
import { createReadStream, existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { modelName, price, rate, title, tokens } from './cost.js';

const LONG = 200000; // Tool results had 2.3 characters per token in our own transcripts (median of 273).
const files = dir => existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.jsonl') ? [join(dir, e.name)] : []) : [];
const size = c => typeof c === 'string' ? c.length : Array.isArray(c) ? c.reduce((n, x) => n + (typeof x?.text === 'string' ? x.text.length : 0), 0) : 0;
const kindOf = path => {
  if (!/[\\/]subagents[\\/]/.test(path)) return null;
  try { return JSON.parse(readFileSync(path.replace(/\.jsonl$/, '.meta.json'), 'utf8')).agentType || 'other subagent'; } catch { return 'other subagent'; }
};

// When a plan's limit refuses a request, Claude Code writes that into the transcript, with the time the limit is lifted.
const HOUR = 36e5, WINDOW = { five_hour: 5 * HOUR, seven_day: 168 * HOUR };
function limitOf(d, at) {
  if (d.isApiErrorMessage !== true || d.error !== 'rate_limit') return null;
  const q = d.quotaLimits || d.apiErrorParams?.rate_limit_info || {}, said = (Array.isArray(d.message.content) ? d.message.content : []).map(c => c?.text || '').join(' ');
  if (q.status && q.status !== 'rejected') return null;
  const reset = q.resetsAt > 0 ? q.resetsAt * 1000 : null, type = String(q.rateLimitType || (/\b(session|5-hour) limit/i.test(said) ? 'five_hour' : /\b(weekly|opus|sonnet|fable) limit/i.test(said) ? 'seven_day' : reset ? reset - at > WINDOW.five_hour ? 'seven_day' : 'five_hour' : ''));
  const span = Object.keys(WINDOW).find(k => type.startsWith(k)); if (!span) return null;
  const family = ((/opus|sonnet|fable|haiku/i.exec(type) || /hit your (opus|sonnet|fable) limit/i.exec(said) || []).at(-1) || '').toLowerCase() || null;
  const from = reset ? reset - WINDOW[span] : at - WINDOW[span];
  return { name: family ? family[0].toUpperCase() + family.slice(1) + ' limit' : span === 'five_hour' ? 'session limit' : 'weekly limit', span, family, at, reset, from: from < at ? from : at - WINDOW[span] };
}

// One conversation: its requests in order, and the size of every tool result between them.
async function conversation(path, since) {
  const byId = new Map(), names = new Map(), steps = [], limits = []; let cwd = '';
  for await (const line of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) {
    if (!line.includes('"message"')) continue;
    let d; try { d = JSON.parse(line); } catch { continue; }
    const m = d.message, at = Date.parse(d.timestamp);
    if (!m || at < since) continue;
    if (!cwd && d.cwd) cwd = String(d.cwd);
    const limit = limitOf(d, at); if (limit) { limits.push(limit); continue; }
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
  return { steps, limits, cwd };
}

// Every conversation once. A resumed session repeats earlier requests in a new file. They were paid once.
async function load(folder, since) {
  const seen = new Set(), all = [], hits = new Map();
  for (const path of files(join(folder, 'projects'))) {
    const c = await conversation(path, since), parts = path.split(/[\\/]/), sub = parts.lastIndexOf('subagents');
    for (const l of c.limits) { const key = l.name + Math.round((l.reset || l.at) / 6e5), old = hits.get(key); if (!old || l.at < old.at) hits.set(key, l); }
    const steps = c.steps.filter(s => s.tool || !seen.has(s.id)); steps.forEach(s => s.id && seen.add(s.id));
    if (steps.some(s => s.id)) all.push({ kind: kindOf(path), session: sub > 0 ? parts[sub - 1] : basename(path, '.jsonl'), folder: c.cwd.split(/[\\/]/).filter(Boolean).at(-1) || '', steps });
  }
  return { all, limits: [...hits.values()].sort((a, b) => a.at - b.at) };
}

// What was spent between two moments.
function tally(all, { from = 0, until = Infinity, family = null } = {}) {
  const kinds = new Map(), unknown = new Set(), carried = new Map(), talks = new Map(), out = { sessions: 0, requests: 0, usd: 0, main: { requests: 0, usd: 0, long: 0, again: 0, times: 0 } };
  for (const { kind, session, folder, steps } of all) {
    let last = null, held = [], counted = false;
    const used = new Set();
    for (const s of steps) {
      if (s.tool) { held.push({ ...s, fresh: true }); continue; }
      if (family && !s.model.startsWith(family)) continue;
      const usd = price(s.model, s.t), inside = s.at >= from && s.at < until;
      if (usd === null) { if (inside) unknown.add(s.model); continue; }
      const r = rate(s.model, s.t);
      if (inside) {
        out.requests++; out.usd += usd; if (!kind && !counted) { counted = true; out.sessions++; }
        const key = (kind || '') + '|' + s.model, k = kinds.get(key) || { kind, model: s.model, runs: 0, requests: 0, usd: 0, haiku: 0 };
        if (!used.has(key)) { used.add(key); k.runs++; }
        k.requests++; k.usd += usd; k.haiku += price('haiku-5-5', s.t); kinds.set(key, k);
        const c = talks.get(session) || { folder, from: s.at, until: s.at, usd: 0 }; c.folder ||= folder; c.usd += usd; c.from = Math.min(c.from, s.at); c.until = Math.max(c.until, s.at); talks.set(session, c);
      }
      if (kind) continue;
      if (inside) { out.main.requests++; out.main.usd += usd; if (s.t.prompt > LONG) out.main.long += usd; }
      // A much shorter prompt than before means that the conversation was cleared or summarized. What it carried is gone.
      if (last && s.t.prompt < last.t.prompt * .6) held = held.filter(h => h.fresh);
      // The same prompt as before, but most of it had to be written to the cache again.
      else if (inside && last && last.t.prompt > 20000 && s.t.read < last.t.prompt * .5) { const n = Math.min(last.t.prompt, s.t.prompt) - s.t.read; out.main.times++; out.main.again += n * ((s.t.hour ? r.hour : r.short) - r.read); }
      for (const h of held) {
        if (inside) {
          const c = carried.get(h.tool) || { tool: h.tool, results: 0, usd: 0 };
          if (h.fresh) c.results++;
          c.usd += h.chars / 2.3 * (h.fresh ? (s.t.hour ? r.hour : r.short) : r.read); carried.set(h.tool, c);
        }
        h.fresh = false;
      }
      last = s;
    }
  }
  const dear = m => [...m.values()].sort((a, b) => b.usd - a.usd);
  return { ...out, kinds: dear(kinds), carried: dear(carried), talks: dear(talks), unknown: [...unknown] };
}

// The five hours in a row that cost most.
function heaviest(all) {
  const L = all.flatMap(c => c.steps).filter(s => s.id).map(s => [s.at, price(s.model, s.t) || 0]).sort((a, b) => a[0] - b[0]); let sum = 0, best = null;
  for (let i = 0, j = 0; j < L.length; j++) { sum += L[j][1]; while (L[j][0] - L[i][0] >= WINDOW.five_hour) sum -= L[i++][1]; if (!best || sum > best.usd) best = { usd: sum, from: L[i][0], until: L[j][0] + 1 }; }
  return best;
}

export async function read(folder, { days = 30, now = Date.now(), limit = false } = {}) {
  const since = now - days * 864e5, { all, limits } = await load(folder, since - WINDOW.seven_day), recent = limits.filter(l => l.at >= since);
  const inWindow = l => tally(all, { from: l.from, until: l.at, family: l.family });
  if (limit) {
    const l = recent.at(-1); if (l) return { days, limit: l, ...inWindow(l) };
    const h = heaviest(all.map(c => ({ ...c, steps: c.steps.filter(s => s.tool || s.at >= since) })));
    return { days, limit: null, heaviest: h && { from: h.from, until: h.until }, ...tally(all, h || {}) };
  }
  return { days, ...tally(all, { from: since }), limits: recent.map(l => { const w = inWindow(l); return { ...l, requests: w.requests, usd: w.usd }; }) };
}

const usd = n => '$' + (n && n < .995 ? n.toFixed(n < .0095 ? 4 : 2) : n >= 1000 ? Math.round(n).toLocaleString('en-US') : n.toFixed(2));
const pct = (a, b) => a && a / b < .005 ? '<1%' : Math.round(a / b * 100) + '%';
const when = t => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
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
  const did = `${plural(r.sessions, 'session')}, ${plural(r.requests, 'request')}, ${usd(r.usd)} at API prices`, l = r.limit, h = r.heaviest;
  if (l || h) {
    if (l) L.push(`${l.name[0].toUpperCase() + l.name.slice(1)}, reached on ${when(l.at)}`, '', wrap(`This is what ${l.family ? l.name.split(' ')[0] + ' did' : 'Claude Code did'} on this machine from ${when(l.from)}, when that window began, until the limit: ${did}.`));
    else L.push(wrap(`No limit was reached in the last ${r.days} days. These were the five hours that cost most: ${when(h.from)} to ${when(h.until)}.`), '', wrap(`${did}.`));
    L.push('', wrap('On a subscription you do not pay this amount. It shows what weighed most. Work on another machine or on claude.ai counts towards the same limits and is not in here.'), '');
    if (r.talks.length > 1) L.push('Which conversation, with its subagents', table(r.talks.slice(0, 5).map(c => [(c.folder || 'unknown folder').slice(0, 30), `${when(c.from)} to ${when(c.until)}`, usd(c.usd), pct(c.usd, r.usd)])), '');
  } else {
    L.push(`Claude Code on this machine, last ${r.days} days`, did, '', wrap('On a subscription you do not pay this amount, but the same work counts towards your limits.'), '');
    if (r.limits?.length) L.push(`You reached a limit ${plural(r.limits.length, 'time')}`, table(r.limits.slice(-5).map(x => [when(x.at), x.name, usd(x.usd) + ' in that window'])), '', '  What filled the last one: just-api spend --limit', '');
  }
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
  const r = await read(folder, { days, limit: process.argv.includes('--limit') });
  if (!r.requests) fail(`No Claude Code requests of the last ${days} days in ${join(folder, 'projects')}. Claude Code keeps its transcripts for 30 days, unless you changed that. Another folder: --folder <path>`);
  console.log(process.argv.includes('--json') ? JSON.stringify(r, null, 1) : text(r));
}
