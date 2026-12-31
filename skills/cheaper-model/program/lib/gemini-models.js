// Which Gemini names answer as another model, which are off, and what the newer models ignore or refuse. Runs in the browser and on a server.
// All dates and rules are Google's: https://aistudio.google.com/docs/deprecations and https://aistudio.google.com/docs/whats-new-gemini-3.6
// Nothing here was sent to the real API. Google Cloud has its own dates: CLOUD.
export const READ = '31 December 2026', SOURCE = 'https://aistudio.google.com/docs/deprecations', PAGE = 'https://just-api.ai/gemini-2-5-flash-no-longer-available';
// [kind, date, the model that answers or that Google recommends, names]. "to": requests go on to that model without an error. "off": no answer.
const T = `to 2026-12-01 gemini-3.5-flash-lite gemini-2.5-flash
to 2026-12-01 gemini-3.8-flash gemini-2.5-pro
to 2026-12-15 gemini-4-carbon gemini-4-argon
to 2026-10-08 gemini-3.6-flash gemini-3.5-flash
to 2026-10-08 gemini-3.8-flash gemini-3.7-flash
to 2026-12-10 gemini-omni-1.2-flash gemini-omni-1.1-flash
to 2026-11-06 gemini-embedding-2 gemini-embedding-2-preview
off 2027-01-30 gemini-3.8-flash-tts gemini-2.5-flash-preview-tts gemini-2.5-pro-preview-tts gemini-3.1-flash-tts-preview
off 2027-03-15 gemini-3.1-flash-lite-image gemini-2.5-flash-image
off 2027-03-31 gemini-live-1 gemini-2.5-flash-native-audio-preview-12-2025
off 2027-05-07 gemini-3.5-flash-lite gemini-3.1-flash-lite
off 2026-07-28 gemini-3.8-flash gemini-2.5-computer-use-preview-10-2025
off 2026-06-25 gemini-3-pro-image gemini-3-pro-image-preview
off 2026-06-25 gemini-nano-banana-3 gemini-3.1-flash-image-preview
off 2026-06-01 gemini-3.6-flash gemini-2.0-flash gemini-2.0-flash-001
off 2026-06-01 gemini-3.1-flash-lite gemini-2.0-flash-lite gemini-2.0-flash-lite-001
off 2026-05-25 gemini-3.1-flash-lite gemini-3.1-flash-lite-preview
off 2026-03-31 gemini-3.1-flash-lite gemini-2.5-flash-lite-preview-09-2025
off 2026-03-09 gemini-3.1-pro-preview gemini-3-pro-preview
off 2026-02-17 gemini-3.5-flash-lite gemini-2.5-flash-preview-09-2025
off 2026-01-15 gemini-nano-banana-3 gemini-2.5-flash-image-preview
off 2026-01-14 gemini-embedding-2 text-embedding-004
off 2025-12-09 gemini-4-live gemini-live-2.5-flash-preview gemini-2.0-flash-live-001
off 2025-12-09 gemini-3.1-flash-lite gemini-2.0-flash-lite-preview gemini-2.0-flash-lite-preview-02-05
off 2025-12-02 gemini-3.8-flash gemini-2.5-pro-preview-03-25 gemini-2.5-pro-preview-05-06 gemini-2.5-pro-preview-06-05
off 2025-11-18 gemini-3.6-flash gemini-2.5-flash-preview-05-20
off 2025-11-14 gemini-nano-banana-3 gemini-2.0-flash-preview-image-generation`.split('\n').map(l => l.split(' '));
const END = new Map(T.flatMap(([kind, date, use, ...names]) => names.map(n => [n, { kind, date, use }])));
const SERVED = new Set('gemini-helium gemini-4-neon gemini-4-hydrogen gemini-4-carbon gemini-3.8-flash gemini-3.6-flash gemini-3.5-flash-lite gemini-3.1-pro-preview gemini-3-flash-preview gemini-2.5-flash-lite gemini-embedding-2 gemini-embedding-001 gemini-live-1 gemini-4-live gemini-3.8-live gemini-3.8-flash-tts gemini-3.8-flash-lite-tts gemini-omni-1.2-flash gemini-nano-banana-3 gemini-nano-banana-2.1 gemini-3-pro-image gemini-3.1-flash-image gemini-3.1-flash-lite-image'.split(' '));
// Google Cloud (Vertex AI, now the Gemini platform): the same names end there on other days, and nothing is passed on.
const CLOUD = new Map([['gemini-2.5-pro', ['2026-10-20', 'gemini-3.8-flash']], ['gemini-2.5-flash', ['2026-10-20', 'gemini-3.5-flash-lite']], ['gemini-2.5-flash-lite', ['2026-10-20', 'gemini-3.5-flash-lite']], ['gemini-3.6-flash', ['2027-01-28', 'gemini-4-hydrogen']], ['gemini-3.7-flash', ['2027-01-28', 'gemini-4-hydrogen']], ['gemini-2.0-flash', ['2026-06-01', 'gemini-3.5-flash-lite']], ['gemini-2.0-flash-lite', ['2026-06-01', 'gemini-3.5-flash-lite']]]);
export const day = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const baseOf = id => String(id ?? '').replace(/^.*[/]/, '').replace(/[.-]+$/, '');
// { id, name, state: 'other' | 'off' | 'soon' | 'on' | 'unknown', date, use, say }
export function geminiStatus(id, now = Date.now(), cloud = false) {
  const name = baseOf(id);
  if (cloud) {
    const c = CLOUD.get(name.replace(/-001$/, '')); if (!c) return { id, name, state: SERVED.has(name) || END.has(name) ? 'on' : 'unknown', say: `We know no end date on Google Cloud (${READ}).` };
    const off = Date.parse(c[0]) <= now; return { id, name, state: off ? 'off' : 'soon', date: c[0], use: c[1], say: `Its retirement date on Google Cloud ${off ? 'was' : 'is'} ${day(c[0])}.` };
  }
  const e = END.get(name);
  if (!e) return SERVED.has(name) ? { id, name, state: 'on', say: 'Served, with no end date yet.' } : { id, name, state: 'unknown', say: `Not in our list of ${READ}.` };
  const past = Date.parse(e.date) <= now;
  if (e.kind === 'to') return { id, name, state: past ? 'other' : 'soon', date: e.date, use: e.use, say: past ? `Since ${day(e.date)} ${e.use} answers under this name, without an error. New users can get a 404.` : `From ${day(e.date)} ${e.use} answers under this name.` };
  return { id, name, state: past ? 'off' : 'soon', date: e.date, use: e.use, say: `Google ${past ? 'switched' : 'switches'} it off on ${day(e.date)}.` };
}
const NAME = /(?<![\w.-])(?:gemini-(?:\d|live|embedding|helium|omni|nano)[a-z0-9.-]*|text-embedding-004)(?![\w])/g;
export const onCloud = text => /vertexai|aiplatform\.googleapis|google[-_]vertex|ChatVertexAI|publishers\/google\/models/i.test(text);
export function geminiIn(text, now) { // every Gemini model of our list that a text names, once, with its lines
  const src = String(text ?? ''), by = new Map(), cloud = onCloud(src); let line = 1, at = 0;
  for (const m of src.matchAll(NAME)) {
    for (; at < m.index; at++) if (src[at] === '\n') line++;
    const k = m[0].replace(/[.-]+$/, ''); if (geminiStatus(k, now).state === 'unknown') continue;
    if (!by.has(k)) by.set(k, []); const l = by.get(k); if (l.at(-1) !== line) l.push(line);
  }
  const rank = { off: 0, other: 1, soon: 2, on: 3 };
  return [...by].map(([id, lines]) => ({ ...geminiStatus(id, now, cloud), lines })).sort((a, b) => rank[a.state] - rank[b.state]);
}
// The rules of 3.5 Flash, 3.5 Flash-Lite, 3.6, 3.7, 3.8 and Gemini 4. The rest still takes the old settings.
const strict = name => /^gemini-(3\.[5-8]-flash|4-|helium)/.test(name) && !/tts|live|image/.test(name);
const answers = (id, now, cloud) => { const s = geminiStatus(id, now, cloud); return s.state === 'other' || s.state === 'off' ? s.use : s.name; };
const LEVEL = 'Use `thinking_level` instead: `minimal`, `low`, `medium` or `high` for 3.5 Flash-Lite, and `low`, `medium` or `high` for 3.8 Flash.';
const RULES = [
  { re: /["'`]?\b(?:temperature|top_?p)\b["'`]?\s*[:=]\s*(?!=)/i, does: 'ignored', say: 'Ignored without a warning. The status stays 200, so an answer that you kept steady with `temperature: 0` can vary now. Take the line out. A value outside the allowed range gets a 400.' },
  { re: /["'`]?\btop_?k\b["'`]?\s*[:=]\s*(?!=)/i, does: 'ignored', say: 'Ignored without a warning by `generateContent`, refused with a 400 by the Interactions API. Take the line out.' },
  { re: /\bcandidate_?count\b["'`]?\s*[:=]\s*(?!=)/i, does: 'refused', say: 'Not supported since Gemini 3. Send the request more than once instead.' },
  { re: /\bthinking_?budget\b/i, does: 'replaced', say: `Made for Gemini 2.5. ${LEVEL}` },
  { re: /\bthinking_?level\b["'`]?\s*[:=]\s*["'`]?\w*\.?minimal/i, only: /^gemini-(3\.8-flash|4-)/, does: 'refused', say: '3.8 Flash and most Gemini 4 models refuse `minimal`. The lowest level is `low`.' },
];
// Dollars for a million tokens of text, standard speed, from Google's price list: input, output, cached input. 3.8 and 3.6 Flash cost twice as much from 1 January 2027.
const PRICES = { 'gemini-4-carbon': [4, 20, 0.2], 'gemini-4-neon': [3, 15, 0.15], 'gemini-4-hydrogen': [1.5, 7.5, 0.075], 'gemini-helium': [1.5, 7.5, 0.075], 'gemini-3.5-flash-lite': [0.3, 2.5, 0.03], 'gemini-3.1-flash-lite': [0.25, 1.5, 0.025], 'gemini-3-flash-preview': [0.5, 3, 0.05], 'gemini-2.5-flash-lite': [0.1, 0.4, 0.01] }, UP = '2027-01-01';
export function geminiPrice(id, now = Date.now()) {
  const s = geminiStatus(id, now), name = s.state === 'other' ? s.use : s.name;
  return /^gemini-3\.[68]-flash$/.test(name) ? (Date.parse(UP) <= now ? [1.5, 7.5, 0.15] : [0.75, 3.75, 0.075]) : PRICES[name] || null;
}
// { cloud, models, late, look: [{ lines, say, does }], request?: { body, changes, notes } }
export function geminiCheck(text, now = Date.now()) {
  const src = String(text ?? ''), cloud = onCloud(src), models = geminiIn(src, now), late = models.filter(m => m.state !== 'on'), runs = models.map(m => answers(m.id, now, cloud)), look = [];
  let json; try { json = JSON.parse(src); } catch { /* code */ }
  const body = json && typeof json === 'object' && Array.isArray(json.contents) ? json : null;
  if (!body && (runs.some(strict) || (!models.length && /genai|generativelanguage|generateContent|generate_content/i.test(src)))) {
    const rows = src.split('\n');
    for (const r of RULES) { if (r.only && !runs.some(n => r.only.test(n))) continue; const lines = rows.flatMap((l, i) => r.re.test(l) && !/^\s*(#|\/\/|\*)/.test(l) ? [i + 1] : []); if (lines.length) look.push({ lines, does: r.does, say: r.say }); }
  }
  return { cloud, models, late, look, ...(body ? { request: toNew(body, runs.find(strict)) } : {}) };
}
// A generateContent request, rewritten so that a model from 3.5 Flash on takes it. The model is in the address, so it can be missing in the body.
export function toNew(request, model = '') {
  const b = structuredClone(request), changes = [], notes = [], key = ['generationConfig', 'generation_config', 'config'].find(k => b[k]), g = b[key];
  const lite = /flash-lite/.test(model), drop = (o, k, say) => { if (o && k in o) { delete o[k]; changes.push(say); } };
  if (b.model) { const s = geminiStatus(b.model); if (s.state === 'other' || s.state === 'off') { b.model = String(b.model).replace(s.name, s.use); changes.push(`\`${s.name}\` is now \`${s.use}\`, the model that ${s.state === 'other' ? 'answers already' : 'Google recommends'}.`); } }
  for (const k of ['temperature', 'topP', 'top_p', 'topK', 'top_k']) drop(g, k, `\`${k}\` is gone. The new models ignore it without a warning.`);
  for (const k of ['candidateCount', 'candidate_count']) if (g && k in g) { if (g[k] > 1) notes.push('You asked for several answers at once. Send the request more than once instead.'); drop(g, k, `\`${k}\` is gone. It is not supported since Gemini 3.`); }
  const t = g?.thinkingConfig ?? g?.thinking_config;
  for (const [k, to] of [['thinkingBudget', 'thinkingLevel'], ['thinking_budget', 'thinking_level']]) if (t && k in t) {
    const n = Number(t[k]), level = n < 0 ? null : n === 0 && lite ? 'minimal' : n <= 1024 ? 'low' : n <= 8192 ? 'medium' : 'high'; delete t[k];
    if (level && !(to in t)) t[to] = level;
    changes.push(level ? `\`${k}: ${n}\` is now \`${to}: "${level}"\`.${n === 0 ? ' Thinking can no longer be switched off for certain.' : ''}` : `\`${k}: -1\` is gone. Without it the model uses its own level.`);
  }
  if (g && t && !Object.keys(t).length) delete g[g.thinkingConfig ? 'thinkingConfig' : 'thinking_config'];
  const full = c => (c?.parts ?? []).some(p => Object.keys(p).some(k => k !== 'text' || String(p.text).trim()));
  let last = b.contents.length - 1; while (last >= 0 && !full(b.contents[last])) last--;
  if (b.contents[last]?.role === 'model') { const said = b.contents[last].parts.map(p => p.text ?? '').join('').trim(); b.contents.splice(last); changes.push('The last turn is gone. It was a `model` turn, and that gets “Requests ending with a model turn are not supported”.'); if (said) notes.push(`You started the answer with “${said.slice(0, 80)}”. Ask for that form in the system instruction, or use a response schema.`); }
  let from = b.contents.length - 1; while (from >= 0 && !(b.contents[from].role !== 'model' && (b.contents[from].parts ?? []).some(p => p.text?.trim()))) from--;
  const bare = b.contents.slice(from + 1).flatMap(c => { const f = c.role === 'model' && (c.parts ?? []).find(p => p.functionCall || p.function_call); return f && !(f.thoughtSignature || f.thought_signature) ? [(f.functionCall || f.function_call).name] : []; });
  if (bare.length) notes.push(`The call to ${[...new Set(bare)].map(n => `\`${n}\``).join(', ')} comes back without its \`thoughtSignature\`. The new models refuse that with a 400. Send every part of the model’s turn back exactly as you got it. We cannot add a signature here.`);
  return { body: b, changes, notes };
}
