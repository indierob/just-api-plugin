// Which Claude models still answer, on which platform, until when. Nothing here calls a model or sends anything.
// Used by the page /claude-model-not-found, by `just-api models`, by the converter and by the server for agents.
// Read on 28 December 2026: https://platform.claude.com/docs/en/about-claude/model-deprecations , https://docs.aws.amazon.com/bedrock/latest/userguide/model-lifecycle-legacy.html ,
// https://docs.cloud.google.com/gemini/platform/models/deprecations/partner-models , https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule
export const READ = '28 December 2026';
// name: [the ID on the Claude API, Claude API, Amazon Bedrock, Google Cloud, Microsoft Foundry]. A date is the day it is switched off, true means it is served without a date, null means the platform's page does not name it.
const T = {
  'opus-4-5': ['claude-opus-4-5-20251101', '2027-01-22', '2027-05-23', '2027-01-22', '2027-02-22'],
  'sonnet-4-5': ['claude-sonnet-4-5-20250929', '2026-11-30', '2027-04-08', '2026-12-08', '2026-11-30'],
  'opus-4-1': ['claude-opus-4-1-20250805', '2026-08-05', '2027-01-08', null, null],
  'opus-4': ['claude-opus-4-20250514', '2026-06-15', null, null, null],
  'sonnet-4': ['claude-sonnet-4-20250514', '2026-06-15', '2026-10-14', null, null],
  'haiku-3': ['claude-3-haiku-20240307', '2026-04-20', '2026-11-13', '2026-08-23', null],
  'sonnet-3-7': ['claude-3-7-sonnet-20250219', '2026-02-19', '2026-11-13', '2026-05-11', null],
  'haiku-3-5': ['claude-3-5-haiku-20241022', '2026-02-19', null, '2026-07-05', null],
  'opus-3': ['claude-3-opus-20240229', '2026-01-05', null, '2025-08-01', null],
  'sonnet-3-5': ['claude-3-5-sonnet-20241022', '2025-10-28', '2026-11-13', '2026-02-19', null],
  'sonnet-3': ['claude-3-sonnet-20240229', '2025-07-21', '2026-11-13', null, null],
  'claude-2': ['claude-2.1', '2025-07-21', null, null, null],
  'claude-1': ['claude-instant-1.2', '2024-11-06', null, null, null],
};
export const SERVED = 'fable-5-2 fable-5-1 fable-5 mythos-5-2 mythos-5-1 mythos-5 opus-5-6 opus-5-5 opus-5 opus-4-8 opus-4-7 opus-4-6 sonnet-5-6 sonnet-5-5 sonnet-5 sonnet-4-6 haiku-5-5 haiku-4-5'.split(' ');
export const PLATFORMS = { claude: 'Claude API', bedrock: 'Amazon Bedrock', google: 'Google Cloud', foundry: 'Microsoft Foundry' };
export const DATES = Object.fromEntries(Object.entries(T).map(([k, [id, ...d]]) => [k, { id, ...Object.fromEntries(Object.keys(PLATFORMS).map((p, i) => [p, d[i]])) }]));
const MONTHS = 'January February March April May June July August September October November December'.split(' ');
export const day = iso => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const spoken = p => Object.fromEntries(Object.entries(DATES).filter(([, d]) => d[p]).map(([k, d]) => [k, day(d[p])]));
export const ENDS = spoken('claude'), BEDROCK = spoken('bedrock');

export function nameOf(id) { // 'us.anthropic.claude-opus-4-5-20251101-v1:0' -> 'opus-4-5'
  const s = String(id ?? ''), old = /claude-3(?:[-.](\d))?-(opus|sonnet|haiku)/.exec(s), m = /(fable|mythos|opus|sonnet|haiku)-(\d+)(?:[-.](\d{1,2})(?!\d))?/.exec(s);
  return old ? `${old[2]}-3${old[1] ? '-' + old[1] : ''}` : m ? `${m[1]}-${m[2]}${+m[3] ? '-' + m[3] : ''}` : null; // claude-opus-4-0 is Opus 4
}
const olderNames = id => (/claude-2(\.\d)?(?![\d-])/.test(id) ? 'claude-2' : /claude-(instant|1(\.\d)?(?![\d-]))/.test(id) ? 'claude-1' : null);
export const label = name => (name === 'claude-2' ? 'Claude 2' : name === 'claude-1' ? 'Claude 1 and Instant' : name.replace(/^\w/, c => c.toUpperCase()).replace(/-(\d+)(?:-(\d+))?$/, (_, a, b) => ` ${a}${b ? '.' + b : ''}`));
const NEXT = { opus: 'claude-opus-5-6', sonnet: 'claude-sonnet-5-6', haiku: 'claude-haiku-5-5', fable: 'claude-fable-5-2', mythos: 'claude-mythos-5-2' };
export const nextOf = name => NEXT[name?.split('-')[0]] || (name === 'claude-1' ? NEXT.haiku : name === 'claude-2' ? NEXT.opus : null);

// The way a name is written says who it is for.
const bedrockId = to => (/haiku/.test(to) ? `anthropic.${to}` : `global.anthropic.${to}`), gatewayId = to => `anthropic/${to.replace(/-(\d+)-(\d+)$/, '-$1.$2')}`;
const placeOf = id => (/(^|\.|\/)anthropic\.claude/.test(id) ? 'bedrock' : /@/.test(id) ? 'google' : /\banthropic\/claude|claude-(\w+-)?\d+\.\d+/.test(id) && !/claude-(2|1|instant-1)\.\d/.test(id) ? 'gateway' : 'claude');
const DATED = { 'haiku-4-5': 'claude-haiku-4-5-20251001', 'sonnet-3-5': /-(20241022|20240620|latest)$/, 'sonnet-3-7': /-(20250219|latest)$/, 'haiku-3-5': /-(20241022|latest)$/, 'opus-3': /-(20240229|latest)$/ };

// { id, name, label, place, state: 'off' | 'soon' | 'on' | 'wrong' | 'unknown', date, dates, use, say }. `soon` means that there is a date and it is still to come.
export function statusOf(id, now = Date.now()) {
  id = String(id ?? '').trim(); const name = nameOf(id) || olderNames(id), place = placeOf(id), base = { id, name, label: name ? label(name) : null, place };
  if (/claude-(opus|sonnet|haiku|fable|mythos)-latest$/.test(id)) { const to = NEXT[/claude-(\w+)/.exec(id)[1]]; return { ...base, state: 'wrong', use: to, say: `Anthropic has no model with this name. The newest one of this family is \`${to}\`.` }; }
  if (!name) return { ...base, state: 'unknown', say: 'We do not know this name.' };
  const next = nextOf(name), use = place === 'bedrock' ? bedrockId(next) : /anthropic\//.test(id) ? gatewayId(next) : next, d = DATES[name], on = SERVED.includes(name), plain = place === 'claude';
  if (!d && !on) return { ...base, state: 'unknown', use, say: `We do not know ${label(name)}. It may be newer than our list, which is from ${READ}.` };
  if (plain && on && /-\d{8}\b/.test(id) && id !== DATED[name]) return { ...base, state: 'wrong', use: DATED[name] || 'claude-' + name, say: `Anthropic has no model with this date in its name. The ID of ${label(name)} is \`${DATED[name] || 'claude-' + name}\`.` };
  if (plain && on && /-latest$/.test(id)) return { ...base, state: 'wrong', use: 'claude-' + name, say: `There is no \`-latest\` name for this model. The ID is \`claude-${name}\`.` };
  if (on) return { ...base, state: 'on', say: place === 'gateway' ? `The Claude API does not know this name. There it is \`claude-${name}\`. Gateways such as OpenRouter write it this way.` : `${label(name)} is served.` };
  const p = place === 'gateway' ? 'claude' : place, date = d[p], off = date && Date.parse(date) <= now, dates = Object.fromEntries(Object.keys(PLATFORMS).map(k => [k, d[k]]));
  if (!date) return { ...base, state: 'off', dates, use, say: `${PLATFORMS[p]} does not list ${label(name)} any more.` };
  return { ...base, state: off ? 'off' : 'soon', date, dates, use, say: place === 'gateway' ? `Anthropic ${off ? 'switched' : 'switches'} it off on ${day(date)}. Ask the gateway whether it still answers.` : `${off ? 'Switched' : 'Will be switched'} off on ${p === 'claude' ? 'the Claude API' : PLATFORMS[p]} on ${day(date)}.` };
}

const NAME = /(?:[a-z][a-z0-9-]{1,13}\.)?(?:anthropic[./])?claude-(?:3(?:[-.]\d)?-(?:opus|sonnet|haiku)|(?:fable|mythos|opus|sonnet|haiku)-(?:\d+(?:[-.]\d{1,2}(?!\d))?|latest)|instant(?:-\d(?:\.\d)?)?|[12](?:\.\d)?(?![\w.-]*(?:opus|sonnet|haiku)))(?:-v\d(?=@))?(?:[-@]\d{8})?(?:-latest)?(?:-v\d(?::\d)?)?(?![\w])/gi;
export function modelsIn(text, now) { // every Claude model that a text names, once, with its lines
  const src = String(text ?? ''), by = new Map(); let line = 1, at = 0;
  for (const m of src.matchAll(NAME)) { for (; at < m.index; at++) if (src[at] === '\n') line++; const k = m[0]; if (!by.has(k)) by.set(k, []); const l = by.get(k); if (l.at(-1) !== line) l.push(line); }
  const rank = { off: 0, wrong: 1, soon: 2, unknown: 3, on: 4 };
  return [...by].map(([id, lines]) => ({ ...statusOf(id, now), lines })).sort((a, b) => rank[a.state] - rank[b.state]);
}
