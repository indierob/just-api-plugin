// Reads the code of a WordPress plugin (its .zip) and says which models of OpenAI, Claude and Gemini it names, where, and until when each one answers.
// Used by /wordpress-gpt-4o-shutdown and by the count in tests/wordpress. It runs nothing and sends nothing.
import { firstItem } from './first-item.js';
import { openaiIn } from './openai-models.js';
import { modelsIn } from './status.js';
import { geminiIn, geminiStatus } from './gemini-models.js';

const CODE = /\.(php|inc|js|mjs|jsx|ts|tsx|vue|json)$/i, SKIP = /(^|\/)(node_modules|tests?|languages|i18n|docs?|php-mcp-schema)\//i, REMARK = /^\s*(\/\/|\*|\/\*|#|<!--)/;
// The code files of a .zip as [{ name, text }]
export async function codeOf(buffer) {
  const b = new Uint8Array(buffer), v = new DataView(b.buffer, b.byteOffset, b.byteLength), dec = new TextDecoder(), bad = new Error('This is not a .zip file that we can read.');
  let end = b.length - 22; while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw bad;
  const out = []; let at = v.getUint32(end + 16, true);
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    if (at + 46 > b.length || v.getUint32(at, true) !== 0x02014b50) throw bad;
    const how = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), full = v.getUint32(at + 24, true), n = v.getUint16(at + 28, true), head = v.getUint32(at + 42, true), name = dec.decode(b.subarray(at + 46, at + 46 + n));
    at += 46 + n + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    if (!CODE.test(name) || SKIP.test(name) || full > 8e6 || !full) continue;
    const from = head + 30 + v.getUint16(head + 26, true) + v.getUint16(head + 28, true), data = b.subarray(from, from + size);
    out.push({ name, text: how === 0 ? dec.decode(data) : await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text() });
  }
  return out;
}

export const kindOf = id => /^tts-|-tts$/.test(id) ? 'voice' : /^dall-e|image/.test(id) ? 'image' : /^whisper|transcribe/.test(id) ? 'hearing' : /realtime|audio|^gpt-live/.test(id) ? 'talk' : 'text';
// Newer names that our list does not have. With one of them in the code we do not say that nothing is left.
const NEWER = /(?<![\w.-])gpt-(?:5\.[2-9]|[6-9])[\w.-]*/g;
// The model stands where a value goes that nobody has chosen yet: get_option('model', 'gpt-4o-mini'), $a['model'] ?? 'gpt-4o-mini', 'default' => 'gpt-4o-mini', model = 'gpt-4o-mini'
const FIRST = [/\w*(?:get_|option|setting|config|param|attr|apply_filters)\w*\s*\([^()\n]{1,120},\s*['"`]$/i, /(?:\?\?|\?:|\|\|)\s*['"`]$/, /(?:default|model|engine)\w*['"`\]]*\s*(?:=>|=|:)\s*['"`]$/i, /\?[^?\n]{1,90}:\s*['"`]$/];
// Inside a regular expression (^gpt-4o|gpt-4-turbo) a name is something that the code looks for, not a model that it asks.
const PATTERN = (l, i, id) => /[|^]$|\(\?:$/.test(l.slice(0, i)) || /^(?:\||\(\?:|\\)/.test(l.slice(i + id.length));
const cut = (line, i) => { const a = Math.max(0, i - 90), t = line.slice(a, i + 90).trim(); return (a ? '… ' : '') + t + (i + 90 < line.length ? ' …' : ''); };

// A field in the settings where somebody can type the name of any model of OpenAI
const OTHERS = /gemini|claude|anthropic|openrouter|deepseek|siliconflow|mistral|groq|grok|ollama|perplexity|image|voice|tts|embed/i;
const typedIn = text => /custom[ _-]?model/i.test(text) || [...text.matchAll(/<input\b[^>]{0,500}/g)].some(([t]) => /model/i.test(t) && /type=\\?["']text/.test(t) && !OTHERS.test(t.replace(/^[\s\S]{0,40}\bclass=\\?["'][^"']*["']/, '')));

// A name after // on the same line, or one that is only compared with the start of another name, is not asked for.
const ASIDE = before => /(?:^|\s)\/\/\s/.test(before) || /\b(?:str_starts_with|str_contains|strpos|stripos|startsWith|includes|indexOf)\s*\([^()]*$/.test(before);

// Claude and Gemini. direct: it calls the maker itself. lists: it also asks for the maker's own list of models. gone: every model that it names is off.
// temp: temperature stands in the code that asks Claude. Claude 4.7 and later refuse every value but 1.
// part: the place where the code takes only the first part of Claude's answer as the text. The Claude 5 models think first
// unless the request says otherwise, and then the first part is the thinking and has no text.
const OTHER = { claude: { host: 'api.anthropic.com', list: /anthropic\.com\/v1\/models/, names: /claude-/, in: (t, now) => modelsIn(t, now).filter(m => m.place === 'claude') }, gemini: { host: 'generativelanguage.googleapis.com', list: /\/v1(?:beta)?\/models(?:['"`?]|\/?\?)/, names: /gemini-/, in: (t, now) => geminiIn(t, now).filter(m => m.name.startsWith('gemini-')) } };
const WARM = /['"`]?temperature['"`]?\s*(?:=>|:|\]\s*=)/;
// A file that talks to several makers: only the functions that ask Claude count, the temperature beside them may be for another maker
const ELSE = /api\.openai\.com|generativelanguage\.googleapis|api\.(?:deepseek|groq|mistral|x|moonshot|z|cohere|perplexity)\.|openrouter\.ai|dashscope/;
function nearClaude(text) {
  if (!ELSE.test(text)) return text;
  const cuts = [0, ...[...text.matchAll(/\bfunction\b[^\n;{]*[{\n]/g)].map(m => m.index), text.length];
  return cuts.slice(0, -1).map((a, i) => {
    const f = text.slice(a, cuts[i + 1]), at = f.search(/api\.anthropic\.com/);
    if (at < 0) return i && /anthropic|claude/i.test(f.slice(0, f.indexOf('{') + 1)) ? f : '';
    const next = f.slice(at).search(ELSE);
    return f.slice(ELSE.test(f.slice(0, at)) ? at : 0, next < 0 ? f.length : at + next);
  }).join('\n');
}
const THINKS = /claude-(?:opus|sonnet|haiku|fable|mythos)-5(?![0-9])/;
const PART = /(?<![\]\w])\$?\w+\s*\[\s*['"]content['"]\s*\]\s*\[\s*0\s*\]\s*\[\s*['"]text['"]\s*\](?!\s*\[)|(?<!\](?:->|\??\.))\bcontent\s*(?:\?\.)?\[\s*0\s*\]\s*(?:->|\??\.)\s*text\b/;
const BY_TYPE = /['"]type['"]\s*\][^;\n]{0,24}={2,3}\s*['"]text['"]|['"]text['"]\s*={2,3}[^;\n]{0,40}['"]type['"]|(?:->|\.)type\s*={2,3}\s*['"]text['"]/;
function firstPart(name, text) {
  if (BY_TYPE.test(text)) return null;
  const lines = text.split('\n'), i = lines.findIndex(l => PART.test(l) && !REMARK.test(l) && !/raw/i.test(l));
  return i < 0 ? null : { file: name.replace(/^[^/]*\//, ''), line: i + 1, text: lines[i].trim().slice(0, 160) };
}
export function readOther(files, which, now = Date.now()) {
  const o = OTHER[which], by = new Map(); let direct = false, lists = false, temp = false, part = null;
  for (const { name, text } of files) {
    if (text.includes(o.host)) { direct = true; if (o.list.test(text) || (!/api\.openai\.com/.test(text) && /['"`/]models['"`?]/.test(text) && !/\/models['"`]?\s*\.\s*['"`]\//.test(text))) lists = true; if (which === 'claude' && WARM.test(nearClaude(text))) temp = true; if (which === 'claude' && !part) part = firstPart(name, text); }
    if (!o.names.test(text)) continue;
    const lines = text.split('\n'), file = name.replace(/^[^/]*\//, '');
    for (const m of o.in(text, now)) for (const l of m.lines) {
      const src = lines[l - 1], i = src.indexOf(m.id); if (i < 0 || REMARK.test(src) || PATTERN(src, i, m.id) || ASIDE(src.slice(0, i))) continue;
      if (!by.has(m.id)) { const { lines: _, ...rest } = m; by.set(m.id, { ...rest, places: [] }); }
      by.get(m.id).places.push({ file, line: l, text: cut(src, i), first: FIRST.some(r => r.test(src.slice(Math.max(0, i - 160), i))) });
    }
  }
  const rank = { off: 0, wrong: 1, other: 2, soon: 3, unknown: 4, on: 5 }, models = [...by.values()].sort((a, b) => rank[a.state] - rank[b.state]);
  if (part && (!models.some(m => THINKS.test(m.id)) || files.some(f => /['"`]thinking['"`]/.test(f.text)))) part = null;
  return { direct, lists, temp, part, models, gone: models.length > 0 && models.every(m => m.state === 'off' || m.state === 'wrong') };
}

// limit: it sends max_tokens to Chat Completions and never max_completion_tokens. The newer models refuse that.
// part: the place where it takes the text from the first item of OpenAI's answer. With a model that reasons first the text is not there.
// { direct, lists, typed, limit, part, models: [{ id, name, kind, state, date, use, places: [{ file, line, text, first }] }], newer: [name], verdict, claude, gemini }
export function readPlugin(files, now = Date.now(), day = Date.parse('2027-01-14')) {
  const by = new Map(), newer = new Set(); let direct = false, lists = false, typed = false, limit = false, part = null;
  for (const { name, text } of files) {
    if (text.includes('api.openai.com')) { direct = true; if (/openai\.com\/v1\/models|['"`/]models['"`]/.test(text)) lists = true; }
    if (text.includes('api.openai.com') && text.includes('chat/completions') && text.includes('max_tokens')) limit = true;
    if (!part && /openai/i.test(text)) { const f = firstItem(text, name)[0]; if (f) part = { file: name.replace(/^[^/]*\//, ''), line: f.line, text: f.text }; }
    if (!typed && /model/i.test(text) && typedIn(text)) typed = true;
    if (!/gpt-|dall-e-|whisper-1|tts-1|davinci-002|babbage-002|['"`]o[134]\b/.test(text)) continue;
    const lines = text.split('\n'), file = name.replace(/^[^/]*\//, '');
    for (const m of openaiIn(text, now)) for (const l of m.lines) {
      const src = lines[l - 1]; if (REMARK.test(src)) continue;
      const at = [...src.matchAll(new RegExp(m.id.replace(/\./g, '\\.') + '(?![\\w])', 'g'))].map(x => x.index).filter(j => !PATTERN(src, j, m.id)); if (!at.length) continue;
      const i = at[0], before = src.slice(Math.max(0, i - 160), i);
      if (!by.has(m.id)) { const { lines: _, ...rest } = m; by.set(m.id, { ...rest, kind: kindOf(m.name), places: [] }); }
      by.get(m.id).places.push({ file, line: l, text: cut(src, i), first: FIRST.some(r => r.test(before)) });
    }
    for (const m of text.matchAll(NEWER)) newer.add(m[0].replace(/[.-]+$/, ''));
  }
  if (files.some(f => f.text.includes('max_completion_tokens'))) limit = false;
  const rank = { off: 0, soon: 1, on: 2 }, models = [...by.values()].sort((a, b) => rank[a.state] - rank[b.state]), text = models.filter(m => m.kind === 'text'), known = new Set(text.map(m => m.id)), more = [...newer].filter(x => !known.has(x) && kindOf(x) === 'text');
  const old = m => m.state === 'off' || (m.state === 'soon' && Date.parse(m.date) <= day);
  const verdict = !text.length ? (more.length ? 'fine' : 'none') : text.every(old) && !more.length ? (text.every(m => m.state === 'off') ? 'gone' : 'stops') : text.some(old) ? 'mixed' : 'fine';
  return { direct, lists, typed, limit, part, models, newer: more, verdict, claude: readOther(files, 'claude', now), gemini: readOther(files, 'gemini', now) };
}

// For the maker: [[old name, new name]] for the text models in the code that are off, that another model answers for, or that end within 45 days.
// Every old OpenAI name becomes gpt-6-luna, so that one set of settings is right for all of them. Only makers that the plugin asks itself.
export function newNames(r, now = Date.now()) {
  const old = m => ['off', 'wrong', 'other'].includes(m.state) || (m.state === 'soon' && Date.parse(m.date) < now + 45 * 864e5);
  const last = id => { for (let i = 0; i < 3; i++) { const s = geminiStatus(id, now); if (!s?.use || !s.date || s.state === 'on') break; id = s.use; } return id; };
  const of = (o, use) => o.direct ? o.models.filter(old).map(m => [m.id, use(m)]).filter(([a, b]) => b && a !== b) : [];
  return [...of({ direct: r.direct, models: r.models.filter(m => m.kind === 'text') }, () => 'gpt-6-luna'), ...of(r.claude, m => m.use), ...of(r.gemini, m => m.use && last(m.use))];
}
// The same as a PHP function. name: the plugin's short name or its title
export function namesPhp(pairs, name, read) {
  const f = (String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'my_plugin').replace(/^(?=\d)/, 'p_'), w = Math.max(...pairs.map(([a]) => a.length));
  return `// Old name => new name. Read on ${read}: https://just-api.ai/wordpress-gpt-4o-shutdown\nfunction ${f}_current_model( $model ) {\n\t$new = array(\n${pairs.map(([a, b]) => `\t\t'${a}'${' '.repeat(w - a.length)} => '${b}',`).join('\n')}\n\t);\n\treturn $new[ $model ] ?? $model;\n}`;
}

// What somebody types: the address of the plugin's page, its short name or its name. Returns { slug } or { search }.
export function whichPlugin(s) {
  const t = String(s ?? '').trim(), u = t.match(/plugins?\/([a-z0-9-]+)/i);
  return u ? { slug: u[1].toLowerCase() } : /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(t) ? { slug: t, search: t } : { search: t };
}
