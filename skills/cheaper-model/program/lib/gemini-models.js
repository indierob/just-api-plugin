// Which Gemini names answer as another model, which are off, and what the newer models ignore or refuse. Runs in the browser and on a server.
// All dates and rules are Google's: https://aistudio.google.com/docs/deprecations and https://aistudio.google.com/docs/whats-new-gemini-3.6
// The older names (1.0, 1.5 and the trial versions of 2.0) are no longer in that table. Their dates are in https://aistudio.google.com/docs/changelog; the newer model in those lines is our choice, not Google's.
// Nothing here was sent to the real API. Google Cloud has its own dates: CLOUD.
export const READ = '1 January 2027', SOURCE = 'https://aistudio.google.com/docs/deprecations', PAGE = 'https://just-api.ai/gemini-2-5-flash-no-longer-available';
// [kind, date, the model that answers or that Google recommends, names]. "to": requests go on to that model without an error. "off": no answer. "old": the same, for a name that Google's table no longer holds.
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
to 2026-03-09 gemini-3.1-pro-preview gemini-3-pro-preview
off 2026-02-17 gemini-3.5-flash-lite gemini-2.5-flash-preview-09-2025
off 2026-01-15 gemini-nano-banana-3 gemini-2.5-flash-image-preview
off 2026-01-14 gemini-embedding-2 text-embedding-004
off 2025-12-09 gemini-4-live gemini-live-2.5-flash-preview gemini-2.0-flash-live-001
off 2025-12-09 gemini-3.1-flash-lite gemini-2.0-flash-lite-preview gemini-2.0-flash-lite-preview-02-05
off 2025-12-02 gemini-3.8-flash gemini-2.5-pro-preview-03-25 gemini-2.5-pro-preview-05-06 gemini-2.5-pro-preview-06-05
off 2025-11-18 gemini-3.6-flash gemini-2.5-flash-preview-05-20
off 2025-11-14 gemini-nano-banana-3 gemini-2.0-flash-preview-image-generation gemini-2.0-flash-exp-image-generation
old 2025-12-09 gemini-3.6-flash gemini-2.0-flash-exp
old 2025-12-09 gemini-3.8-flash gemini-2.0-pro-exp gemini-2.0-pro-exp-02-05
old 2025-12-02 gemini-3.6-flash gemini-2.0-flash-thinking-exp gemini-2.0-flash-thinking-exp-01-21 gemini-2.0-flash-thinking-exp-1219
old 2025-11-18 gemini-3.5-flash-lite gemini-2.5-flash-lite-preview-06-17
old 2025-09-29 gemini-3.5-flash-lite gemini-1.5-flash gemini-1.5-flash-latest gemini-1.5-flash-001 gemini-1.5-flash-002 gemini-1.5-flash-8b gemini-1.5-flash-8b-latest gemini-1.5-flash-8b-001
old 2025-09-29 gemini-3.8-flash gemini-1.5-pro gemini-1.5-pro-latest gemini-1.5-pro-001 gemini-1.5-pro-002
old 2025-06-26 gemini-3.8-flash gemini-2.5-pro-exp-03-25
old 2025-02-18 gemini-3.5-flash-lite gemini-pro gemini-1.0-pro gemini-1.0-pro-latest gemini-1.0-pro-001
old 2024-07-12 gemini-3.5-flash-lite gemini-pro-vision gemini-1.0-pro-vision gemini-1.0-pro-vision-latest`.split('\n').map(l => l.split(' '));
const END = new Map(T.flatMap(([kind, date, use, ...names]) => names.map(n => [n, { kind, date, use }])));
const SERVED = new Set('gemini-helium gemini-4-neon gemini-4-hydrogen gemini-4-carbon gemini-3.8-flash gemini-3.6-flash gemini-3.5-flash-lite gemini-3.1-pro-preview gemini-3-flash-preview gemini-2.5-flash-lite gemini-embedding-2 gemini-embedding-001 gemini-live-1 gemini-4-live gemini-3.8-live gemini-3.8-flash-tts gemini-3.8-flash-lite-tts gemini-omni-1.2-flash gemini-nano-banana-3 gemini-nano-banana-2.1 gemini-3-pro-image gemini-3.1-flash-image gemini-3.1-flash-lite-image'.split(' '));
// Google Cloud (Vertex AI, now the Gemini platform): the same names end there on other days, and nothing is passed on. [end, Google's replacement or '', closed to new projects since]
// The list says 20 October 2026 for the 2.5 models. Google's notice to customers lets projects go on that used them in the three months before: https://github.com/dimagi/open-chat-studio/issues/4509
const CLOUD = new Map([['gemini-2.5-pro', ['2027-03-31', 'gemini-3.8-flash', '2026-10-20']], ['gemini-2.5-flash', ['2027-03-31', 'gemini-3.5-flash-lite', '2026-10-20']], ['gemini-2.5-flash-lite', ['2027-01-28', 'gemini-3.5-flash-lite', '2026-10-20']], ['gemini-3.6-flash', ['2027-01-28', 'gemini-4-hydrogen']], ['gemini-3.7-flash', ['2027-01-28', 'gemini-4-hydrogen']], ['gemini-2.5-flash-image', ['2027-03-15', 'gemini-3.1-flash-lite-image']], ['text-embedding-004', ['2027-04-01', '']], ['gemini-2.0-flash', ['2026-06-01', 'gemini-3.5-flash-lite']], ['gemini-2.0-flash-lite', ['2026-06-01', 'gemini-3.5-flash-lite']],
  ['gemini-1.5-pro', ['2025-09-24', 'gemini-3.5-flash-lite', '', true]], ['gemini-1.5-pro-002', ['2025-09-24', 'gemini-3.5-flash-lite', '', true]], ['gemini-1.5-flash', ['2025-09-24', 'gemini-3.5-flash-lite', '', true]], ['gemini-1.5-flash-002', ['2025-09-24', 'gemini-3.5-flash-lite', '', true]], ['gemini-1.5-pro-001', ['2025-05-24', 'gemini-3.5-flash-lite', '', true]], ['gemini-1.5-flash-001', ['2025-05-24', 'gemini-3.5-flash-lite', '', true]], ['gemini-pro', ['2025-04-21', 'gemini-3.5-flash-lite', '', true]], ['gemini-1.0-pro', ['2025-04-21', 'gemini-3.5-flash-lite', '', true]], ['gemini-1.0-pro-002', ['2025-04-21', 'gemini-3.5-flash-lite', '', true]], ['gemini-1.0-pro-vision', ['2025-04-21', 'gemini-3.5-flash-lite', '', true]]]);
/** The names that end, for the calendar: [{ date, use, names }], over Google's own address and on Google Cloud. */
export const ENDING = T.filter(([kind]) => kind === 'off').map(([, date, use, ...names]) => ({ date, use, names })), CLOUD_ENDING = [...CLOUD].map(([name, [date, use]]) => ({ date, use, names: [name] }));
// Where Google Cloud serves the newer models. No single region of the United States serves the ones for text. Its table of 25 December 2026:
export const PLACES = 'https://docs.cloud.google.com/gemini/platform/resources/locations', CLOUDPAGE = PAGE + '#cloud';
const AT = new Map(Object.entries({
  'gemini-helium': 'global us', 'gemini-4-neon': 'global us eu', 'gemini-4-hydrogen': 'global us eu', 'gemini-4-carbon': 'global us eu', 'gemini-4-argon': 'global us eu europe-west2 asia-southeast1',
  'gemini-3.8-flash': 'global us eu northamerica-northeast1 asia-northeast1', 'gemini-3.7-flash': 'global us eu', 'gemini-3.6-flash': 'global us eu', 'gemini-3.5-flash-lite': 'global us eu asia-south1',
  'gemini-3.5-flash': 'global us eu northamerica-northeast1 europe-west2 europe-west3 asia-south1 asia-southeast1 asia-northeast1 australia-southeast1',
  'gemini-3.1-flash-lite': 'global us eu', 'gemini-3.1-pro-preview': 'global', 'gemini-3-flash-preview': 'global', 'gemini-embedding-2': 'global us eu', 'gemini-omni-1.2-flash': 'global', 'gemini-3.8-live': 'us eu us-central1 asia-south1',
  'gemini-embedding-001': 'us-west1 us-west4 us-central1 us-east1 us-east4 us-east5 us-south1 northamerica-northeast1 southamerica-east1 europe-west2 europe-west1 europe-west4 europe-west6 europe-west3 europe-north1 europe-central2 europe-west8 europe-southwest1 europe-west9 asia-south1 asia-southeast1 asia-east2 asia-east1 asia-northeast1 australia-southeast1 asia-northeast3 me-west1 me-central1 me-central2',
  'gemini-3.1-flash-image': 'global us eu', 'gemini-3.1-flash-lite-image': 'global', 'gemini-3-pro-image': 'global', 'gemini-nano-banana-3': 'global', 'gemini-nano-banana-2.1': 'global',
}).map(([k, v]) => [k, v.split(' ')]));
const and = a => a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a[0], ticks = a => a.map(x => `\`${x}\``), served = a => a.length > 12 ? 'single regions such as `us-central1` and `europe-west1`' : and(ticks(a));
export const placesOf = id => AT.get(baseOf(id)) || AT.get(baseOf(id).replace(/-001$/, '')) || null;
export const day = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const baseOf = id => String(id ?? '').replace(/^.*[/]/, '').replace(/[.-]+$/, '');
// { id, name, state: 'other' | 'off' | 'soon' | 'on' | 'unknown', date, use, say }
export function geminiStatus(id, now = Date.now(), cloud = false) {
  const name = baseOf(id);
  if (cloud) {
    const c = CLOUD.get(name) || CLOUD.get(name.replace(/-001$/, '')); if (!c) return { id, name, state: SERVED.has(name) || (END.has(name) && END.get(name).kind !== 'old') ? 'on' : 'unknown', say: `We know no end date on Google Cloud (${READ}).` };
    const off = Date.parse(c[0]) <= now, shut = !off && c[2] && Date.parse(c[2]) <= now;
    return { id, name, state: off ? 'off' : 'soon', date: c[0], use: c[1], ...(c[3] && { ours: true }), ...(shut ? { closed: c[2] } : {}), say: shut ? `On Google Cloud it is closed since ${day(c[2])} for new projects and for those that had not used it in the three months before: they get a 404. For the others Google's notice names ${day(c[0])}.` : `Its retirement date on Google Cloud ${off ? 'was' : 'is'} ${day(c[0])}.` };
  }
  const e = END.get(name);
  if (!e) return SERVED.has(name) ? { id, name, state: 'on', say: 'Served, with no end date yet.' } : { id, name, state: 'unknown', say: `Not in our list of ${READ}.` };
  const past = Date.parse(e.date) <= now;
  if (e.kind === 'to') return { id, name, state: past ? 'other' : 'soon', date: e.date, use: e.use, say: past ? `Since ${day(e.date)} ${e.use} answers under this name, without an error. New users can get a 404.` : `From ${day(e.date)} ${e.use} answers under this name.` };
  return { id, name, state: past ? 'off' : 'soon', date: e.date, use: e.use, ...(e.kind === 'old' && { ours: true }), say: `Google ${past ? 'switched' : 'switches'} it off on ${day(e.date)}.` };
}
const NAME = /(?<![\w.-])(?:gemini-(?:\d|live|embedding|helium|omni|nano)[a-z0-9.-]*|text-embedding-004)(?![\w])|(?<=["'`/])gemini-pro(?:-vision)?(?=["'`:])/g;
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
// Where a text sends its requests on Google Cloud: [{ place, line }]. Regions of AWS look different (us-east-1).
const SPOT = '(global|us|eu|(?:us|europe|asia|australia|northamerica|southamerica|me|africa)-[a-z]+\\d+)', WHERE = [new RegExp(`\\blocations/${SPOT}/`, 'g'), new RegExp(`//${SPOT}-aiplatform\\.googleapis`, 'g'), new RegExp(`aiplatform\\.${SPOT}\\.rep\\.googleapis`, 'g'), new RegExp(`(?:location|region)["'\`]?\\s*(?::\\s*(?:str|string|Optional\\[str\\])(?:\\s*\\|\\s*None)?\\s*=|[:=]|,|\\|\\||\\?\\?|\\bor\\b)\\s*["'\`]?${SPOT}(?![\\w-])`, 'gi')];
export function placesIn(text) {
  const src = String(text ?? ''), got = new Map(); if (!onCloud(src)) return [];
  for (const re of WHERE) for (const m of src.matchAll(re)) { const line = src.slice(0, m.index).split('\n').length; got.set(m[1].toLowerCase() + line, { place: m[1].toLowerCase(), line }); }
  return [...got.values()].sort((a, b) => a.line - b.line);
}
// The 404 of Google Cloud, read from its text: { model, place, publisher, why, say, use }
export function cloudRefusal(text, now = Date.now()) {
  const src = String(text ?? ''), m = /Publisher model\s+[`'"\\]*(?:[^`'"\s]*?\/(?=(?:locations|publishers|models)\/))?(?:locations\/([\w-]+)\/)?(?:publishers\/([\w-]+)\/)?(?:models\/)?([\w][\w.@-]+)[`'"\\]*\s+was not found/i.exec(src) || /(?:locations\/([\w-]+)\/)?(?:publishers\/([\w-]+)\/)?models\/([\w.@-]+)[`'"\\]*\s+was not found or your project/i.exec(src);
  if (!m) return null;
  const place = m[1] || null, publisher = m[2] || 'google', model = m[3], s = geminiStatus(model, now, true), at = placesOf(model), r = (why, say, use = '') => ({ model, place, publisher, why, say, use });
  if (publisher !== 'google' && /^gemini-/.test(model)) return r('publisher', `The address says \`publishers/${publisher}\`. For Gemini it is \`publishers/google\`.`);
  if (publisher !== 'google') return r('partner', `\`${model}\` is a model of a partner (${publisher}), not of Google. It has to be enabled for your project in Model Garden, and it is served in few locations.${/^claude/.test(model) ? ' Some Claude models are switched off there too: https://just-api.ai/claude-model-not-found' : ''}`);
  if (s.state === 'off' || s.closed) return r('retired', s.closed ? `Google closed \`${model}\` on ${day(s.closed)} for new projects and for those that had not used it in the three months before. Your key and your project are fine.` : `\`${model}\` is off on Google Cloud since ${day(s.date)}.`, s.ours ? '' : s.use);
  if (at && place && !at.includes(place)) return r('place', `Google does not serve \`${model}\` in \`${place}\`. It is served in ${served(at)}.`);
  if (at) return r('access', `Google's table lists \`${model}\`${place ? ` in \`${place}\`` : ', but not in every location'}. ${place ? 'So look at the project: is it the right one, and is the Vertex AI API enabled there?' : `It is served in ${served(at)}.`}`);
  if (END.has(model) || SERVED.has(model) || /-latest$/.test(model)) return r('other', `We do not find \`${model}\` in Google Cloud's table. It is a name of the Gemini API, with a key from Google AI Studio.`);
  return r('unknown', `We do not find \`${model}\` in Google Cloud's table of models. It may be off there, or the name has a typing mistake.`);
}
// Google's own library asks another version of the API since 3.0.0 (6 November 2026, Python and JavaScript): v1, before v1beta. The names with -latest and -preview, speech, Live API and
// context caching are only on v1beta. https://github.com/googleapis/python-genai/blob/main/CHANGELOG.md and https://aistudio.google.com/api-reference/api-versions
export const VERSION_PAGE = 'https://just-api.ai/gemini-model-not-found-api-version';
const BETA = /-latest$|-preview(?:-|$)|-tts(?:-|$)|^gemini-(?:live|omni)|-live(?:-|$)/, SET = "`http_options=types.HttpOptions(api_version='v1beta')`, in JavaScript `apiVersion: 'v1beta'`";
// The 404 of the Gemini API, read from its text: { model, version, why, say, use }
export function apiRefusal(text, now = Date.now()) {
  const src = String(text ?? ''), m = /models\/([\w.:/-]+?)[`'"\\]*\s+is not found for API version\s+(v\d\w*)(?:,? or is not supported for\s+(\w+))?/i.exec(src) || /not found:\s+models\/([\w.:/-]+?)[`'"\\]*\s+for api version\s+(v\d\w*)/i.exec(src);
  if (!m) return null;
  const model = m[1], version = m[2], call = m[3] || '', s = geminiStatus(model, now), r = (why, say, use = '') => ({ model, version, why, say, use }), preview = `${model}-preview`;
  const onBeta = n => version === 'v1' && BETA.test(n) ? ` It is only on \`v1beta\`, so set the version too: ${SET}.` : '';
  if (/[:/]/.test(model)) return r('prefix', `The name has the prefix of a library or a gateway in it. Google knows it without: \`${model.split(/[:/]/).pop()}\`.`);
  if (!/^(gemini|gemma|imagen|veo|lyria|text-embedding|embedding|aqa|learnlm|nano|genie)/.test(model)) return r('maker', `\`${model}\` is not a model of Google. The request went to the wrong maker: look at the provider and at the address in your settings.`);
  if (s.state === 'off' && version === 'v1' && BETA.test(model)) return r('off', `\`${model}\` is an old name, and \`v1\` has no names with \`-preview\` or \`-latest\`. Google's list says that it was switched off on ${day(s.date)}.`, s.use);
  if (s.state === 'off') return r('off', `Google switched \`${model}\` off on ${day(s.date)}. No version of the API has it any more.`, s.use);
  if (version === 'v1' && BETA.test(model)) return r('version', `\`${model}\` is only on \`v1beta\`, and your request went to \`v1\`. Google's library does that by itself since version 3.0 of 6 November 2026. Set the version: ${SET}. Or ask for a model with a fixed name, such as \`gemini-3.8-flash\`.`);
  if (/embedding/.test(model) && /generate/i.test(call)) return r('method', `\`${model}\` makes vectors and writes no text. Call \`embedContent\` for it, and a text model for \`${call}\`.`);
  if (/bidi/i.test(call) && !/live/.test(model)) return r('method', `The request came from the Live API, and \`${model}\` does not speak it. Take a live model, for example \`gemini-live-1\`.`);
  if (/^generate|^stream/i.test(call) && /live/.test(model)) return r('method', `\`${model}\` is made for the Live API. For \`${call}\` take a text model.`);
  if (SERVED.has(preview) || (END.has(preview) && geminiStatus(preview, now).state !== 'off')) return r('name', `Google's list has no \`${model}\`. There the name is \`${preview}\`.${onBeta(preview)}`);
  if (s.state === 'other') return r('new', `Since ${day(s.date)} Google answers this name with \`${s.use}\`. Projects that had not used it before can get a 404 instead.`, s.use);
  if (s.state === 'on' || s.state === 'soon') return r('served', `Google's list has \`${model}\`. So look at the address and at the key: ask \`GET https://generativelanguage.googleapis.com/v1beta/models\` with the same key, and see whether the name is there.`);
  return r('unknown', `We do not find \`${model}\` in Google's list. The name may have a typing mistake, or it is newer than our list (${READ}). \`GET https://generativelanguage.googleapis.com/v1beta/models\` shows the names that your key can use.`);
}
// Code that makes a client of Google's library without a version, and then asks for something that only v1beta has: [{ lines, does: 'version', say }]
const CLIENT = /\bgenai\.(?:Client|NewClient)\(|\bnew GoogleGenAI\(|\bGoogleGenAIChatGenerator\(/;
function onlyBeta(src) {
  if (!CLIENT.test(src) || /api_?version/i.test(src) || onCloud(src)) return [];
  const rows = src.split('\n'), code = l => !/^\s*(#|\/\/|\*)/.test(l), names = new Set();
  const lines = rows.flatMap((l, i) => { if (!code(l)) return []; const got = [...l.matchAll(/["'`](?:models\/)?(gemini-[a-z0-9.-]+)["'`]/g)].map(m => m[1]).filter(n => BETA.test(n) && geminiStatus(n).state !== 'off'); got.forEach(n => names.add(n)); return got.length ? [i + 1] : []; });
  const calls = rows.flatMap((l, i) => code(l) && /\bcaches\.create\(|\blive\.connect\(/.test(l) ? [i + 1] : []), why = "Google's library asks `v1` since its version 3.0 (6 November 2026), and ";
  return [...(lines.length ? [{ lines, does: 'version', say: `${why}${and(ticks([...names]))} ${names.size > 1 ? 'are' : 'is'} only on \`v1beta\`: a 404. Set the version: ${SET}.` }] : []), ...(calls.length ? [{ lines: calls, does: 'version', say: `${why}${calls.some(i => /caches/.test(rows[i - 1])) ? 'context caching' : 'the Live API'} is only on \`v1beta\`. Set the version: ${SET}.` }] : [])];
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
// Dollars for a million tokens of text, standard speed, from Google's price list: input, output, cached input. 3.8 and 3.6 Flash cost twice as much since 1 January 2027.
const PRICES = { 'gemini-4-carbon': [4, 20, 0.2], 'gemini-4-neon': [3, 15, 0.15], 'gemini-4-hydrogen': [1.5, 7.5, 0.075], 'gemini-helium': [1.5, 7.5, 0.075], 'gemini-3.5-flash-lite': [0.3, 2.5, 0.03], 'gemini-3.1-flash-lite': [0.25, 1.5, 0.025], 'gemini-3-flash-preview': [0.5, 3, 0.05], 'gemini-2.5-flash-lite': [0.1, 0.4, 0.01] }, UP = '2027-01-01';
export function geminiPrice(id, now = Date.now()) {
  const s = geminiStatus(id, now), name = s.state === 'other' ? s.use : s.name;
  return /^gemini-3\.[68]-flash$/.test(name) ? (Date.parse(UP) <= now ? [1.5, 7.5, 0.15] : [0.75, 3.75, 0.075]) : PRICES[name] || null;
}
// { cloud, models, late, look: [{ lines, say, does }], refused?, request?: { body, changes, notes } }
export function geminiCheck(text, now = Date.now()) {
  const src = String(text ?? ''), cloud = onCloud(src), models = geminiIn(src, now), late = models.filter(m => m.state !== 'on'), runs = models.map(m => answers(m.id, now, cloud)), look = [];
  let json; try { json = JSON.parse(src); } catch { /* code */ }
  const body = json && typeof json === 'object' && Array.isArray(json.contents) ? json : null;
  if (!body && (runs.some(strict) || (!models.length && /genai|generativelanguage|generateContent|generate_content/i.test(src)))) {
    const rows = src.split('\n');
    for (const r of RULES) { if (r.only && !runs.some(n => r.only.test(n))) continue; const lines = rows.flatMap((l, i) => r.re.test(l) && !/^\s*(#|\/\/|\*)/.test(l) ? [i + 1] : []); if (lines.length) look.push({ lines, does: r.does, say: r.say }); }
  }
  if (cloud && !body) {
    const names = [...new Set(models.flatMap(m => m.state === 'off' || m.closed ? [m.use] : [m.name]))].filter(n => AT.has(n)), spots = placesIn(src), by = new Map();
    for (const { place, line } of spots) { const no = names.filter(n => !AT.get(n).includes(place)); if (no.length) by.set(place, { no, lines: [...(by.get(place)?.lines ?? []), line] }); }
    for (const [place, { no, lines }] of by) look.push({ lines, does: 'absent', say: `Google does not serve ${and(ticks(no))} in \`${place}\`: a 404. ${no.length > 1 ? 'All of them are' : 'It is'} served in ${and(ticks(no.map(n => AT.get(n)).reduce((a, b) => a.filter(x => b.includes(x)))))}.` });
    const rows = src.split('\n'), bare = names.length && !/["'`]global["'`]/.test(src) ? rows.flatMap((l, i) => /(?:\}|%s|["'`]\s*\+\s*["'`])-aiplatform\.googleapis\.com/.test(l) && !/^\s*(#|\/\/|\*)/.test(l) ? [i + 1] : []) : [];
    if (bare.length) look.push({ lines: bare, does: 'address', say: 'With `global` this address does not exist. There it is `https://aiplatform.googleapis.com`, without a location in front. For `us` and `eu` Google documents `https://aiplatform.us.rep.googleapis.com` and `https://aiplatform.eu.rep.googleapis.com`.' });
  }
  if (!body) look.push(...onlyBeta(src));
  const refused = cloudRefusal(src, now) || apiRefusal(src, now);
  return { cloud, models, late, look, ...(refused ? { refused } : {}), ...(body ? { request: toNew(body, runs.find(strict)) } : {}) };
}
// A generateContent request, rewritten so that a model from 3.5 Flash on takes it. The model is in the address, so it can be missing in the body.
export function toNew(request, model = '') {
  const b = structuredClone(request), changes = [], notes = [], key = ['generationConfig', 'generation_config', 'config'].find(k => b[k]), g = b[key];
  const lite = /flash-lite/.test(model), drop = (o, k, say) => { if (o && k in o) { delete o[k]; changes.push(say); } };
  if (b.model) { const s = geminiStatus(b.model); if (s.state === 'other' || s.state === 'off') { b.model = String(b.model).replace(s.name, s.use); changes.push(`\`${s.name}\` is now \`${s.use}\`, the model that ${s.state === 'other' ? 'answers already' : s.ours ? 'we would take' : 'Google recommends'}.`); } }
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
