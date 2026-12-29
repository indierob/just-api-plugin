// Which models of OpenRouter a text names, and which of them are gone or have an end date.
// The list is public and needs no key: https://openrouter.ai/api/v1/models (documented at openrouter.ai/docs/guides/overview/models).
import { openaiStatus } from './openai-models.js';

export const LIST = 'https://openrouter.ai/api/v1/models', ONE = 'https://openrouter.ai/api/v1/model/';
// Makers that had models there once. The makers of today come from the list itself.
const ONCE = ['openai', 'anthropic', 'google', 'meta-llama', 'mistralai', 'deepseek', 'x-ai', 'qwen', 'microsoft', 'cohere', 'perplexity', 'nousresearch', 'gryphe', '01-ai', 'databricks', 'openchat', 'cognitivecomputations', 'undi95', 'sao10k', 'nvidia', 'moonshotai', 'z-ai', 'minimax', 'thudm', 'inflection', 'ai21', 'amazon', 'liquid', 'fireworks', 'huggingfaceh4', 'openrouter'];
const FAMILY = /gpt|claude|gemini|gemma|llama|mi[sx]tral|deepseek|grok|qwen|phi-|command|sonar|nova|kimi|glm|hermes|mythomax|codex|codestral|devstral|ministral|pixtral|nemotron|minimax|^o\d|wizardlm|dolphin|yi-/;
const COMMON = new Set(['gpt', 'chatgpt', 'claude', 'gemini', 'latest', 'preview', 'instruct', 'chat', 'exp', 'free', 'beta', 'thinking', 'turbo', 'experimental', 'high', 'low', 'extended']);
const words = id => (id.split('/')[1] || '').replace(/:.*/, '').split(/[^a-z]+/).filter(w => w.length > 2 && !COMMON.has(w));

// openrouter/ in front (LiteLLM) and ~ (names that follow the newest model) are understood. Web addresses, packages (@openai/…) and GitHub actions (…@v1) are not models.
export function routerIds(text, list = []) {
  const makers = new Set([...ONCE, ...list.map(m => m.id.replace(/^~/, '').split('/')[0])]), have = new Set(list.map(m => m.id)), found = new Map();
  text.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/(?<![\w@./~-])(?:openrouter\/)?(~?([a-z0-9][a-z0-9-]*)\/([a-z0-9](?:[a-z0-9._-]*[a-z0-9])?)(?::[a-z]+)?)(?![\w/@-])/g)) {
      const [all, id, maker, name] = m, quoted = /["'`]/.test(line[m.index - 1] || '') && /["'`]/.test(line[m.index + all.length] || '');
      if (!makers.has(maker) || (!have.has(id) && !(FAMILY.test(name) && (/\d|latest/.test(name) || quoted)))) continue;
      if (!found.has(id)) found.set(id, []);
      if (!found.get(id).includes(i + 1)) found.get(id).push(i + 1);
    }
  });
  return [...found].map(([id, lines]) => ({ id, lines }));
}

export const price = m => [m.pricing.prompt, m.pricing.completion].map(p => { const d = Number(p) * 1e6; return d ? '$' + (d >= 0.1 ? d.toFixed(2) : Number(d.toPrecision(2))) : '$0'; }).join(' / ');
// Newer models of the same maker without an end date. For OpenAI its own replacement comes first.
export function instead(id, list, n = 2) {
  const bare = id.replace(/^~/, '').replace(/:.*/, ''), maker = bare.split('/')[0], own = words(bare), old = list.find(m => m.id === bare);
  const text = m => { const o = m.architecture?.output_modalities; return !o || (o.length === 1 && o[0] === 'text'); };
  const all = list.filter(m => m.id.startsWith(maker + '/') && !m.id.includes(':') && m.id !== bare && !m.expiration_date && text(m) && !words(m.id).some(w => ['cyber', 'guard', 'safeguard', 'oss', 'codex', 'pro'].includes(w) && !own.includes(w)));
  const use = maker === 'openai' && openaiStatus(bare.slice(7)).use, first = use && list.find(m => m.id === 'openai/' + use);
  const shared = m => words(m.id).filter(w => own.includes(w)).length, family = m => m.id.split('/')[1].replace(/\d{4,}/g, '').replace(/[\d.]+/g, '').replace(/-+/g, '-').replace(/-$/, '');
  // The newest of every family: first those with the same word in the name (flash, haiku, mini), then the cheapest of the newest families.
  const newest = new Map();
  for (const m of [...all].sort((x, y) => y.created - x.created)) if (!newest.has(family(m))) newest.set(family(m), m);
  const heads = [...newest.values()].filter(m => m !== first), near = heads.filter(shared).sort((x, y) => shared(y) - shared(x) || y.created - x.created).slice(0, first ? 0 : 2);
  const rest = [...near, ...heads.filter(m => !near.includes(m)).slice(0, 6).sort((x, y) => x.pricing.prompt - y.pricing.prompt)];
  return [...(first ? [first] : []), ...rest].slice(0, n).map(m => ({ id: m.id, name: m.name, price: price(m), official: m === first || undefined,
    without: old ? (old.supported_parameters || []).filter(p => ['temperature', 'top_p', 'stop', 'logprobs', 'tools', 'structured_outputs', 'seed'].includes(p) && !(m.supported_parameters || []).includes(p)) : [] }));
}

// ask(id) looks up one name, because aliases and endings such as :nitro are not in the list. It gives the model, or null when OpenRouter answers 404.
export async function routerCheck(text, list, ask, now = Date.now()) {
  const by = new Map(list.map(m => [m.id, m])), out = [];
  for (const { id, lines } of routerIds(text, list)) {
    const m = by.get(id) || (ask ? await ask(id) : null), date = m?.expiration_date || null;
    const x = { id, lines, state: !m ? 'gone' : date ? 'ends' : 'on' };
    if (date) Object.assign(x, { date, days: Math.ceil((Date.parse(date) - now) / 864e5) });
    if (m?.alias_target) x.follows = m.alias_target.slug;
    // OpenAI has its own dates. OpenRouter can go on longer, for example through Azure, or stop on the same day without having said so.
    const home = x.state === 'on' && id.startsWith('openai/') ? openaiStatus(id.slice(7).replace(/:.*/, '')) : null;
    if (home?.date) x.home = { state: home.state, date: home.date };
    if (x.state !== 'on') x.instead = instead(id, list);
    if (!m && id.includes(':') && by.has(id.replace(/:.*/, ''))) x.paid = { id: id.replace(/:.*/, ''), price: price(by.get(id.replace(/:.*/, ''))) };
    out.push(x);
  }
  return out;
}
export const ending = list => list.filter(m => m.expiration_date).sort((a, b) => a.expiration_date.localeCompare(b.expiration_date) || a.id.localeCompare(b.id));
