// One conversation with an OpenAI model, or with any model behind an address that speaks the same way.
// "openai:gpt-6-luna" uses the Responses API, "chat:gpt-4.1" Chat Completions. A level can follow: "openai:gpt-6-luna:low".
// OPENAI_API_KEY goes only to OPENAI_BASE_URL, or to api.openai.com. JUST_API_OPENAI_BODY='{"temperature":0}' adds fields to every request.
const HOME = 'https://api.openai.com/v1';
export const isOpenAI = m => /^(openai|chat):/.test(m || '');
export function readModel(m) {
  const [, way, id, effort] = m.match(/^(openai|chat):(.*?)(?::(none|minimal|low|medium|high|xhigh|max))?$/);
  return { way, id, effort };
}

// Dollars for a million tokens, standard speed, read on 28 December 2026: input, output, cached input, cache write. "long": prompts above 272,000 tokens cost twice the input and 1.5 times the output.
const PRICES = {
  'gpt-6.3-astra': [8, 40, 0.4, 10, 'long'], 'gpt-6.2-astra': [8, 40, 0.4, 10, 'long'], 'gpt-6-astra': [10, 50, 1, 12.5, 'long'],
  'gpt-6.2-sol': [2, 10, 0.1, 2.5, 'long'], 'gpt-6.1-sol': [2, 10, 0.1, 2.5, 'long'], 'gpt-6-sol': [2, 10, 0.2, 2.5, 'long'],
  'gpt-6.1-terra': [1, 5, 0.05, 1.25, 'long'], 'gpt-6-luna': [0.1, 0.5, 0.01, 0.125, 'long'],
  'gpt-5.6-sol': [5, 30, 0.5, 6.25, 'long'], 'gpt-5.6-terra': [2, 12, 0.2, 2.5, 'long'], 'gpt-5.6-luna': [0.2, 1.2, 0.02, 0.25, 'long'],
  'gpt-5.5': [5, 30, 0.5, 5, 'long'], 'gpt-5.4': [2.5, 15, 0.25, 2.5, 'long'], 'gpt-5.4-mini': [0.75, 4.5, 0.075, 0.75], 'gpt-5.4-nano': [0.2, 1.25, 0.02, 0.2],
  'gpt-5.2': [1.75, 14, 0.175, 1.75], 'gpt-5.1': [1.25, 10, 0.125, 1.25],
  'gpt-4.1': [2, 8, 0.5, 2], 'gpt-4.1-mini': [0.4, 1.6, 0.1, 0.4], 'gpt-4o': [2.5, 10, 1.25, 2.5], 'gpt-4o-mini': [0.15, 0.6, 0.075, 0.15],
};
export const priceOf = id => PRICES[id.replace(/-\d{4}-\d{2}-\d{2}$/, '')] || null;
export function costOf(id, u) {
  const p = priceOf(id);
  if (!p) return null;
  const twice = p[4] && u.input + u.read + u.write > 272000;
  return ((u.input * p[0] + u.read * p[2] + u.write * p[3]) * (twice ? 2 : 1) + u.output * p[1] * (twice ? 1.5 : 1)) / 1e6;
}

// When OpenAI switches a model off, and what it recommends instead. From https://developers.openai.com/api/docs/deprecations, read on 28 December 2026.
const ENDS = [
  ['2026-10-23', 'gpt-5.6-sol', 'gpt-4 gpt-4-turbo o1 o3-mini'], ['2026-10-23', 'gpt-5.6-terra', 'gpt-3.5-turbo o4-mini'], ['2026-10-23', 'gpt-5.6-luna', 'gpt-4.1-nano'],
  ['2026-12-11', 'gpt-6.2-sol', 'gpt-5 o3'], ['2026-12-11', 'gpt-6.1-terra', 'gpt-5-mini'], ['2026-12-11', 'gpt-6-luna', 'gpt-5-nano'],
  ['2027-01-14', 'gpt-6-luna', 'gpt-4o gpt-4o-mini gpt-4.1 gpt-4.1-mini'], ['2027-04-01', 'gpt-6.2-sol', 'gpt-5.1'], ['2027-04-01', 'gpt-6-luna', 'gpt-5.4-nano'],
];
export function lifeOf(model, today = new Date().toISOString().slice(0, 10)) {
  if (process.env.OPENAI_BASE_URL) return null; // Azure and others keep their own dates.
  const id = readModel(model).id.replace(/-\d{4}-\d{2}-\d{2}$/, ''), e = ENDS.find(x => x[2].split(' ').includes(id));
  if (!e) return null;
  const day = new Date(e[0] + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }), off = today >= e[0];
  return { off, day, next: e[1], say: off ? `OpenAI switched ${id} off on ${day}. It recommends ${e[1]}.` : `OpenAI switches ${id} off on ${day} and recommends ${e[1]}. Save what your agent does today: afterwards there is nothing left to compare with.` };
}

const wait = ms => new Promise(ok => setTimeout(ok, ms));
async function post(url, body, until) {
  for (let attempt = 0; ; attempt++) {
    let r, text;
    const left = until - Date.now();
    if (left <= 0) throw new Error('No answer in time.');
    try {
      r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(process.env.OPENAI_API_KEY && { authorization: `Bearer ${process.env.OPENAI_API_KEY}` }) }, body: JSON.stringify(body), signal: AbortSignal.timeout(left) });
      text = await r.text();
    } catch (e) {
      if (Date.now() >= until) throw new Error('No answer in time.');
      if (attempt >= 3) throw new Error(`${new URL(url).host} did not answer: ${e.cause?.message || e.message}`);
      await wait(500 * 2 ** attempt); continue;
    }
    let j; try { j = JSON.parse(text); } catch { j = null; }
    if (r.ok && j) return j;
    const why = j?.error?.message || text.slice(0, 200);
    if ((r.status === 429 && j?.error?.code !== 'insufficient_quota') || r.status >= 500) if (attempt < 5) { await wait(Math.min(30000, 1000 * Number(r.headers.get('retry-after')) || 1000 * 2 ** attempt)); continue; }
    throw new Error(`${new URL(url).host} answered ${r.status}: ${why}`);
  }
}

// Gives the same kind of result as Claude Code does, so that the rest of the program need not know who answered.
export async function talk({ model, system, input, tools = [], call, timeout = 240000, turns = 40 }) {
  const { way, id, effort } = readModel(model), base = (process.env.OPENAI_BASE_URL || HOME).replace(/\/+$/, ''), until = Date.now() + timeout;
  if (!process.env.OPENAI_API_KEY && base === HOME) return { is_error: true, result: 'OPENAI_API_KEY is not set. Create a key at https://platform.openai.com/api-keys' };
  let extra;
  try { extra = JSON.parse(process.env.JUST_API_OPENAI_BODY || '{}'); } catch { return { is_error: true, result: 'JUST_API_OPENAI_BODY is not valid JSON.' }; }
  const sum = { input: 0, read: 0, write: 0, output: 0 }, served = {}, chat = way === 'chat';
  // OpenAI takes letters, digits, "_" and "-" in the name of a function.
  const names = new Map(), fns = tools.map(t => {
    const f = t.function || t, name = f.name.replace(/[^\w-]/g, '_').slice(0, 64);
    names.set(name, f.name);
    const fn = { name, description: f.description, parameters: f.parameters || f.input_schema || f.inputSchema || { type: 'object', properties: {} }, strict: f.strict ?? false };
    return chat ? { type: 'function', function: fn } : { type: 'function', ...fn };
  });
  const said = chat ? [{ role: 'system', content: system }, { role: 'user', content: input }] : [{ role: 'user', content: input }];
  let cost = 0, n = 0;
  const end = (is_error, result) => ({ is_error, result, num_turns: n, total_cost_usd: base === HOME && priceOf(id) ? cost : null, usage: { input_tokens: sum.input, cache_read_input_tokens: sum.read, cache_creation_input_tokens: sum.write, output_tokens: sum.output }, modelUsage: served });
  const run = async (name, args) => {
    let input; try { input = JSON.parse(args || '{}'); } catch { return JSON.stringify({ status: 400, body: { error: 'The arguments are not valid JSON.' } }); }
    return JSON.stringify(names.has(name) ? await call(names.get(name), input) : { status: 404, body: { error: `There is no tool "${name}".` } });
  };
  try {
    while (n < turns) {
      const r = await post(base + (chat ? '/chat/completions' : '/responses'), chat
        ? { model: id, messages: said, ...(fns.length && { tools: fns }), ...(effort && { reasoning_effort: effort }), ...extra }
        : { model: id, instructions: system, input: said, store: false, ...(fns.length && { tools: fns }), ...(effort && { reasoning: { effort } }), ...extra }, until);
      n++; served[r.model || id] = {};
      const u = r.usage || {}, d = u.input_tokens_details || u.prompt_tokens_details || {}, read = d.cached_tokens || 0, write = d.cache_write_tokens || 0;
      const one = { input: Math.max(0, (u.input_tokens ?? u.prompt_tokens ?? 0) - read - write), read, write, output: u.output_tokens ?? u.completion_tokens ?? 0 };
      for (const k in sum) sum[k] += one[k];
      cost += costOf(id, one) || 0;
      if (chat) {
        const c = r.choices?.[0], m = c?.message;
        if (!m) return end(true, 'The answer has no message.');
        if (c.finish_reason === 'length') return end(true, 'The answer was cut off: length.');
        said.push(m);
        if (!m.tool_calls?.length) return end(false, m.content || m.refusal || '');
        for (const t of m.tool_calls) said.push({ role: 'tool', tool_call_id: t.id, content: await run(t.function.name, t.function.arguments) });
      } else {
        if (r.status === 'incomplete' || r.status === 'failed') return end(true, `The answer was cut off: ${r.incomplete_details?.reason || r.error?.message || r.status}.`);
        said.push(...r.output);
        const calls = r.output.filter(o => o.type === 'function_call');
        if (!calls.length) return end(false, r.output.filter(o => o.type === 'message').flatMap(o => o.content).map(c => c.text || c.refusal || '').join(''));
        for (const c of calls) said.push({ type: 'function_call_output', call_id: c.call_id, output: await run(c.name, c.arguments) });
      }
    }
    return end(true, `Still calling tools after ${turns} turns.`);
  } catch (e) { return end(true, e.message); }
}
