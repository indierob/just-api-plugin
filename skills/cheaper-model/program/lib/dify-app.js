// Reads an app exported from Dify (the .yml, or the app.yaml in an .ifpkg): which steps ask OpenAI for a model that is off or ends soon, and the same file with a model that stays.
import { openaiStatus } from './openai-models.js';

/** The first version of Dify's OpenAI plugin that knows GPT-6, and the newest one on 29 December 2026 as its marketplace names it. */
export const FIRST = '1.0.7', NEWEST = 'langgenius/openai:1.3.0@0104077dc29a3f6547dd53763c7817da71fcafda6f8ae2b5b404fbf21f7a2792';
const GONE = ['temperature', 'top_p', 'presence_penalty', 'frequency_penalty', 'seed', 'logprobs', 'top_logprobs'];
const NOT_CHAT = /embedding|rerank|moderation|whisper|transcribe|tts|image|dall-e|realtime|audio/;
const older = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };
const plain = v => v.replace(/^(['"])(.*)\1$/, '$2');

/** difyCheck(text of the exported file) -> { error } or { rows, changed, plugin, voice, left, text } */
export function difyCheck(text, now = new Date()) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n', lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  if (!lines.some(l => /^kind: *['"]?app\b/.test(l))) return { error: /^\s*[{[]/.test(text) ? 'This is JSON. Dify exports its apps as YAML.' : 'I see no line “kind: app”, so it is not an app exported from Dify. From an .ifpkg file I need the app.yaml that is inside.' };
  const at = l => l.match(/^ */)[0].length;
  // Where the key of a line starts (-1: an empty line or a line inside a longer text), and whether the line starts an item of a list.
  const col = lines.map(() => -1), dash = lines.map(l => /^ *- /.test(l));
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]; if (!l.trim()) continue;
    col[i] = l.match(/^ *(?:- +)*/)[0].length;
    const m = l.slice(col[i]).match(/^((?:[^\s'":#][^:]{0,200}|'[^']{0,200}'|"[^"]{0,200}"):(?: +|$))?(.*)$/), v = m?.[2] ?? '';
    if (/^[|>][-+\d]{0,2} *$/.test(v)) { const c = m[1] ? col[i] : at(l); while (i + 1 < lines.length && (!lines[i + 1].trim() || at(lines[i + 1]) > c)) i++; }
    else if (/^['"]/.test(v)) { const q = v[0], open = x => !(q === "'" ? x.replace(/''/g, '') : x.replace(/\\./g, '')).includes(q); if (open(v.slice(1))) { do i++; while (i < lines.length && open(lines[i])); } }
  }
  const key = i => lines[i].slice(col[i]).match(/^([A-Za-z_][\w-]*):(?: +(.*))?$/), first = i => dash[i] && at(lines[i]) < col[i];
  // All keys that belong to the same object as line i: { name: line number }.
  const group = i => {
    const c = col[i], keys = {}, add = j => { const k = col[j] === c && key(j); if (k) keys[k[1]] = j; };
    add(i);
    if (!first(i)) for (let j = i - 1; j >= 0; j--) { if (col[j] < 0) continue; if (at(lines[j]) >= c) { add(j); continue; } if (dash[j]) add(j); break; }
    for (let j = i + 1; j < lines.length; j++) { if (col[j] < 0) continue; if (at(lines[j]) < c) break; add(j); }
    return keys;
  };
  const value = i => plain((key(i)?.[2] ?? '').trim()), end = i => { let j = i + 1; while (j < lines.length && (col[j] < 0 || at(lines[j]) > col[i])) j++; return j; };
  // The line of the key that holds the object of line i.
  const above = i => {
    let j = i; const c = col[i];
    if (!first(j)) do j--; while (j >= 0 && (col[j] < 0 || at(lines[j]) >= c));
    if (j < 0 || col[j] < c) return j;
    const from = at(lines[j]); do j--; while (j >= 0 && (col[j] < 0 || col[j] > from));
    return j;
  };
  const step = i => {
    let j = i;
    for (let n = 0; n < 12 && j >= 0 && col[j] > 0; n++) { j = above(j); if (j < 0) break; const k = key(j)?.[1], g = group(j); if (g.title !== undefined) return value(g.title).slice(0, 80) || 'A step without a name'; if (k === 'value' && g.name !== undefined) return `Variable ${value(g.name)}`.slice(0, 80); }
    return 'The app itself';
  };
  const rows = [], edits = [], used = new Set(); let changed = 0;
  for (let i = 0; i < lines.length; i++) {
    const k = col[i] < 0 ? null : key(i); if (!k || (k[1] !== 'name' && k[1] !== 'model') || !k[2]) continue;
    const model = plain(k[2].trim()); if (!/^(ft:|openai\/)?(gpt|chatgpt|o\d|davinci|babbage)[\w.:/-]*$/.test(model) || NOT_CHAT.test(model)) continue;
    const g = group(i); if (g.provider === undefined || (k[1] === 'name' && g.mode === undefined && g.completion_params === undefined)) continue;
    const provider = value(g.provider), row = { step: step(i), model, provider }; used.add(i);
    if (!/^(langgenius\/openai\/)?openai$/.test(provider)) { rows.push({ ...row, kind: /azure/.test(provider) ? 'azure' : /openrouter/.test(provider) ? 'openrouter' : 'elsewhere' }); continue; }
    const s = openaiStatus(model, now);
    if (s.state === 'on' || s.state === 'unknown') { rows.push({ ...row, kind: s.state === 'on' ? 'stays' : 'unknown' }); continue; }
    const to = s.use, pad = ' '.repeat(col[i]), none = !/^gpt-6\.[2-9]|astra|6\.1-sol/.test(to);
    const p = g.completion_params, removed = []; let json = false;
    // Written by hand on one line: {temperature: 0.3, max_tokens: 1500}
    const flow = p !== undefined && value(p).match(/^\{([\w\s.,:-]*)\}$/), pairs = flow ? flow[1].split(',').map(x => x.trim()).filter(Boolean) : null;
    edits.push([i, i + 1, [lines[i].slice(0, col[i]) + `${k[1]}: ${to}`]]); changed++;
    if (p === undefined) { if (k[1] === 'name') edits.push([i + 1, i + 1, [`${pad}completion_params:`, `${pad}  reasoning_effort: ${none ? 'none' : 'low'}`]]); }
    else {
      const until = end(p), kept = [];
      if (pairs) for (const x of pairs) { const name = x.split(':')[0]; if (GONE.includes(name)) removed.push(name); else if (x.replace(/\s/g, '') === 'response_format:json_object') json = true; else if (name !== 'reasoning_effort') kept.push(`${pad}  ${x}`); }
      else for (let j = p + 1; j < until;) {
        const n = end(j), name = col[j] < 0 ? '' : key(j)?.[1];
        if (GONE.includes(name)) removed.push(name); else if (name === 'reasoning_effort') { /* ours follows */ }
        else if (name === 'response_format' && value(j) === 'json_object') json = true;
        else if (name === 'max_tokens' && !none && Number(value(j)) < 8192) kept.push(`${' '.repeat(col[j])}max_tokens: 8192`);
        else kept.push(...lines.slice(j, n));
        j = n;
      }
      edits.push([p, until, [`${lines[p].slice(0, col[p])}completion_params:`, `${pad}  reasoning_effort: ${none ? 'none' : 'low'}`, ...kept]]);
    }
    rows.push({ ...row, kind: 'changed', state: s.state, date: s.date, to, removed, json, reasons: !none, alias: model === 'gpt-4o' });
  }
  const dep = lines.findIndex(l => /plugin_unique_identifier: *['"]?langgenius\/openai:/.test(l)), plugin = dep < 0 ? null : lines[dep].match(/langgenius\/openai:(\d+\.\d+\.\d+)/)?.[1] ?? null;
  if (changed && plugin && older(plugin, FIRST) && /marketplace_/.test(lines[dep])) edits.push([dep, dep + 1, [lines[dep].replace(/langgenius\/openai:[^\s'"]+/, NEWEST)]]);
  // The names of ending models in other places: code, HTTP steps, tools.
  const left = []; lines.forEach((l, i) => { if (used.has(i) || i === dep || left.length > 19) return; const m = l.match(/(?:["']|\b(?:name|model): ?)(gpt-[\w.-]{1,40}|o[1-4](?:-[\w.-]{1,30})?)\\?(?:["',}]|$)/); if (m && ['off', 'soon'].includes(openaiStatus(m[1].replace(/\\$/, ''), now).state)) left.push({ line: i + 1, model: m[1] }); });
  const v = lines.findIndex(l => /^ *text_to_speech: *$/.test(l)), voice = v >= 0 && lines.slice(v + 1, end(v)).some(l => /^ *enabled: *true *$/.test(l));
  for (const [a, b, put] of edits.sort((x, y) => y[0] - x[0] || y[1] - x[1])) lines.splice(a, b - a, ...put);
  return { rows, changed, plugin, old: Boolean(plugin && older(plugin, FIRST)), voice, left, text: lines.join(eol) };
}

/** The text of app.yaml in an .ifpkg file, which is a ZIP. */
export async function appYaml(buffer) {
  const b = new Uint8Array(buffer), d = new DataView(b.buffer, b.byteOffset, b.byteLength), dec = new TextDecoder();
  if (b.length < 22 || d.getUint32(0, true) !== 0x04034b50) return dec.decode(b);
  let e = b.length - 22; while (e > 0 && e > b.length - 66000 && d.getUint32(e, true) !== 0x06054b50) e--;
  if (d.getUint32(e, true) !== 0x06054b50) throw new Error('The end of this package is missing. Export the app once more.');
  for (let n = d.getUint16(e + 10, true), p = d.getUint32(e + 16, true); n > 0 && p + 46 <= b.length; n--) {
    const how = d.getUint16(p + 10, true), size = d.getUint32(p + 20, true), len = d.getUint16(p + 28, true), start = d.getUint32(p + 42, true), name = dec.decode(b.subarray(p + 46, p + 46 + len));
    if (/(^|\/)app\.ya?ml$/.test(name)) {
      const from = start + 30 + d.getUint16(start + 26, true) + d.getUint16(start + 28, true), data = b.subarray(from, from + size);
      return how === 0 ? dec.decode(data) : new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    p += 46 + len + d.getUint16(p + 30, true) + d.getUint16(p + 32, true);
  }
  throw new Error('There is no app.yaml in this package.');
}
