// What a request costs on each Claude model. Used by the calculator page, the MCP server and `just-api spend`. Runs in browsers and in Node.
// Anthropic's list prices of 26 December 2026, per million tokens: input, output, and what a cache read costs as a share of the input price.
// A cache write costs 1.25 times the input price, or twice as much if it is kept for an hour. The Batch API takes half off.
export const PRICES = {
  'fable-5-2': [8, 40, .025], 'fable-5-1': [10, 50, .025], 'fable-5': [10, 50, .1], 'mythos-5-2': [8, 40, .025], 'mythos-5-1': [10, 50, .025], 'mythos-5': [10, 50, .1],
  'opus-5-6': [4, 20, .05], 'opus-5-5': [4, 20, .05], 'opus-5': [5, 25, .1], 'opus-4-8': [5, 25, .1], 'opus-4-7': [5, 25, .1], 'opus-4-6': [5, 25, .1], 'opus-4-5': [5, 25, .1], 'opus-4-1': [15, 75, .1], 'opus-4': [15, 75, .1],
  'sonnet-5-6': [2, 10, .05], 'sonnet-5-5': [2, 10, .05], 'sonnet-5': [2, 10, .1], 'sonnet-4-6': [3, 15, .1], 'sonnet-4-5': [3, 15, .1], 'sonnet-4': [3, 15, .1],
  'haiku-5-5': [.1, .5, .1], 'haiku-4-5': [1, 5, .1],
};
export const NEWEST = ['fable-5-2', 'opus-5-6', 'sonnet-5-6', 'haiku-5-5'];
export const STEP = 1e5; // Haiku 5.5: a request with a longer prompt pays five times as much for every token.
export const modelName = id => { const m = /(fable|mythos|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(id || ''); return m ? m[1] + '-' + m[2] + (m[3] ? '-' + m[3] : '') : null; };
export const title = m => m.replace(/^\w/, c => c.toUpperCase()).replace(/-(\d+)(?:-(\d+))?$/, (x, a, b) => ' ' + a + (b ? '.' + b : ''));
// Claude 4.7 and later count about 30% more tokens for the same text than the models before.
const old = m => /-4(-[1-6])?$/.test(m);
export const convert = (from, to) => old(from) === old(to) ? 1 : old(from) ? 1.3 : 1 / 1.3;

// The tokens of one request, from the "usage" of the Messages API.
export function tokens(u) {
  const c = u.cache_creation, written = u.cache_creation_input_tokens || 0, hour = c?.ephemeral_1h_input_tokens || 0;
  const t = { fresh: u.input_tokens || 0, short: c ? Math.max(0, written - hour) : written, hour, read: u.cache_read_input_tokens || 0, out: u.output_tokens || 0, searches: u.server_tool_use?.web_search_requests || 0, fast: u.speed === 'fast', us: u.inference_geo === 'us', batch: u.service_tier === 'batch' };
  return { ...t, prompt: t.fresh + t.short + t.hour + t.read };
}
// Dollars for one request, or null if we do not know the price. `rate` has the price of a single token of each kind.
export function rate(model, t) {
  const p = PRICES[model]; if (!p) return null;
  const k = (model === 'haiku-5-5' && t.prompt > STEP ? 5 : 1) * (t.fast && !/haiku|sonnet/.test(model) ? 2 : 1) * (t.us ? 1.1 : 1) * (t.batch ? .5 : 1) / 1e6;
  return { fresh: p[0] * k, short: p[0] * 1.25 * k, hour: p[0] * 2 * k, read: p[0] * p[2] * k, out: p[1] * k };
}
export function price(model, t) {
  const r = rate(model, t);
  return r && t.fresh * r.fresh + t.short * r.short + t.hour * r.hour + t.read * r.read + t.out * r.out + t.searches * .01;
}
const scale = (t, f) => f === 1 ? t : { ...t, fresh: t.fresh * f, short: t.short * f, hour: t.hour * f, read: t.read * f, out: t.out * f, prompt: t.prompt * f };

// Every "usage" in a pasted text: one response, a list of them, one per line, a Claude Code transcript or the result file of a batch.
export function readUsage(text) {
  const found = new Map(), roots = []; let totals = 0, bad = 0;
  try { roots.push(JSON.parse(text)); } catch { for (const line of text.split('\n')) if (line.trim()) try { roots.push(JSON.parse(line)); } catch { bad++; } }
  const add = (u, model, id) => {
    const t = tokens(u), key = id || 'n' + found.size, before = found.get(key);
    if (!before || t.out > before.t.out) found.set(key, { model: modelName(model), t });
  };
  const walk = (x, model) => {
    if (Array.isArray(x)) return x.forEach(y => walk(y, model));
    if (!x || typeof x !== 'object') return;
    if (typeof x.model === 'string') model = x.model;
    if (typeof x.usage?.input_tokens === 'number') { if (x.type === 'result' && x.num_turns > 1) totals++; add(x.usage, model, x.id); }
    else if (typeof x.input_tokens === 'number' && typeof x.output_tokens === 'number') add(x, model);
    else for (const y of Object.values(x)) walk(y, model);
  };
  roots.forEach(x => walk(x));
  return { requests: [...found.values()], totals, bad };
}

// Cost of these requests on every model. `now` is the model that ran them, if the text does not say.
export function compare(requests, now) {
  const from = r => r.model || now || 'sonnet-5-6';
  return Object.keys(PRICES).map(model => {
    let usd = 0, over = 0, longest = 0;
    for (const r of requests) {
      const t = scale(from(r) === model ? r.t : { ...r.t, fast: false }, convert(from(r), model));
      usd += price(model, t); longest = Math.max(longest, t.prompt); if (t.prompt > STEP) over++;
    }
    return { model, usd, over, longest };
  });
}

// The requests of one task, for an agent that is described in numbers. An agent sends one request after each round of tool calls, with everything so far in it.
// a: { fixed, user, calls, result, out, cache: 'none' | '5m' | '1h', warm: share of tasks that find instructions and tools in the cache, batch }
export function plan(a, model) {
  const list = [], kind = a.cache === '1h' ? 'hour' : 'short', warm = a.cache === 'none' ? 0 : a.warm;
  for (let k = 0; k < a.calls; k++) {
    const t = { fresh: 0, short: 0, hour: 0, read: 0, out: a.out, searches: 0, batch: a.batch }, before = a.fixed + a.user + (k - 1) * (a.out + a.result);
    if (a.cache === 'none') t.fresh = a.fixed + a.user + k * (a.out + a.result);
    else if (k) { t.read = before; t[kind] = a.out + a.result; }
    else { t.read = a.fixed * warm; t[kind] = a.fixed * (1 - warm); t[a.calls > 1 ? kind : 'fresh'] += a.user; }
    list.push({ model, t: { ...t, prompt: t.fresh + t.short + t.hour + t.read } });
  }
  return list;
}
