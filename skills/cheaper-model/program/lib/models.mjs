// `just-api models`: every Claude, OpenAI and Gemini model that a project names, and until when it is served.
// Reads files on this machine. Calls no model, sends nothing, changes nothing. (--openai and --openrouter load a public list of models.)
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { filesOf, readable, SKIP } from './migrate.mjs';
import { modelsIn, READ, statusOf } from './status.js';
import { FIRST_PAGE, firstItem, TEXT_FIX, TEXT_LIB } from './first-item.js';
import { behind, day, GUARDS, guarded, NAMES, openaiIn, openaiStatus, unnamed } from './openai-models.js';
import { VERSION_PAGE, CLOUDPAGE, geminiCheck, geminiStatus, PAGE as GEMINI, READ as GREAD } from './gemini-models.js';
import { LIST, ONE, routerCheck } from './openrouter.js';
import { lost } from './signature.js';

const SIGN = 'https://just-api.ai/gemini-missing-thought-signature', GEM = /gemini|generativelanguage|generateContent|google\.genai|google-genai/i;

const TESTS = /(^|\/)(__tests__|tests?|spec|fixtures|docs|examples?)\/|[._](test|spec)\.|\.(mdx?|rst)$/i; // These come last in the list of places.
const DOCS = /\.(mdx?|rst)$/i;
// What OpenAI's own list says now about a name. `live`: name -> the date it gives, or null for "none announced".
export function asked(id, live, now = Date.now()) {
  const ours = openaiStatus(id, now), name = id.replace(/^.*[/]/, ''), date = live.get(name);
  if (!live.has(name)) return ours.state === 'off' ? ours : { ...ours, state: 'unlisted', say: `OpenAI's list for your key does not have it. It is switched off, written wrongly or closed to this key.${ours.date ? ` Its end was announced for ${day(ours.date)}.` : ''}` };
  if (date) { const off = Date.parse(date) <= now; return { ...ours, state: off ? 'off' : 'soon', date, say: `OpenAI ${off ? 'switched' : 'switches'} it off on ${day(date)}.` }; }
  return ours.date ? { ...ours, say: `${ours.say} OpenAI's list for your key still has it, without a date.` } : { ...ours, state: 'on', say: 'Served, with no end date yet.' };
}
export function modelsOf(dir, { docs = false, live } = {}) { // [{ id, state, …, places: [{ file, line }] }]
  const by = new Map(), quiet = new Map(), old = [], first = [], settings = [], unsigned = [], cloud = new Set(); let files = 0, chosen = false;
  // Models with an end date that are no GPT, such as text-embedding-3-small: openaiIn does not look for them.
  const others = [...(live ?? [])].filter(([id, date]) => date && /^[\w.-]+$/.test(id) && !/^(gpt-|chatgpt-|o\d|dall-e-|whisper-1$|tts-1|babbage-002$|davinci-002$|computer-use-)/.test(id)).map(([id]) => [id, new RegExp(`(?<![\\w.-])${id.replace(/\./g, '\\.')}(?![\\w-]|\\.\\d)`)]);
  for (const file of filesOf(dir)) {
    if (SKIP.test(file) || !(readable(file) || (docs && DOCS.test(file)))) continue;
    const path = join(dir, file); let text; try { if (!statSync(path).isFile() || statSync(path).size > 1e6) continue; text = readFileSync(path, 'utf8'); } catch { continue; }
    if (text.includes('\0')) continue;
    files++; const rows = text.split('\n');
    if (/\bSettings\.llm\s*=/.test(text)) chosen = true; // LlamaIndex: one line in one file sets the model for all
    for (const u of unnamed(text)) for (const line of u.lines) if (!/just-api: ok/.test(rows[line - 1])) { const k = u.by + u.call; if (!quiet.has(k)) quiet.set(k, { by: u.by, call: u.call, model: u.model, state: u.state, date: u.date, ...(u.newer ? { newer: u.newer } : {}), ...(u.page ? { page: u.page } : {}), ...(u.maybe ? { maybe: true } : {}), places: [] }); quiet.get(k).places.push({ file, line }); }
    for (const b of behind(text)) if (!/just-api: ok/.test(rows[b.line - 1])) old.push({ file, ...b });
    for (const f of firstItem(text, file)) if (!/just-api: ok/.test(rows[f.line - 1])) first.push({ file, ...f });
    const add = (id, line, more) => { if (/just-api: ok/.test(rows[line - 1])) return; if (!by.has(id)) by.set(id, []); by.get(id).push({ file, line, ...more }); };
    if (GEM.test(text) && !TESTS.test(file)) for (const l of lost(text)) if (!/just-api: ok/.test(rows[l.line - 1])) unsigned.push({ file, ...l });
    if (/gemini-|text-embedding-004|genai/.test(text)) {
      const g = geminiCheck(text); for (const m of g.models) { if (g.cloud) cloud.add(m.id); for (const line of m.lines) add(m.id, line); }
      if (!/\b(gpt-\d|claude-|mistral|llama-)/i.test(text)) for (const l of g.look) for (const line of l.lines) if (!/just-api: ok/.test(rows[line - 1])) settings.push({ file, line, does: l.does, say: l.say });
    }
    for (const [id, other] of others) if (text.includes(id)) rows.forEach((row, i) => { if (other.test(row)) add(id, i + 1); });
    if (!/claude-|gpt-|dall-e|whisper-1|tts-1|\bo[134]\b/.test(text)) continue;
    for (const m of [...modelsIn(text), ...openaiIn(text, undefined, live && (k => live.has(k) || (/^gpt-\d(\.\d+)?(-|$)/.test(k) && !/[A-Z_]/.test(k))))]) { const guards = m.state === 'off' || m.state === 'soon' ? guarded(text, m.lines) : []; for (const line of m.lines) add(m.id, line, guards.includes(line) && { guardrail: true }); }
  }
  const unsaid = [...quiet.values()].filter(u => !u.maybe || !chosen);
  for (const u of unsaid) { const date = live?.get(u.model); if (date) Object.assign(u, { date, state: Date.parse(date) <= Date.now() ? 'off' : 'soon' }); }
  const rank = { off: 0, wrong: 1, unlisted: 1, other: 2, soon: 3, unknown: 4, on: 5 }, test = p => TESTS.test(p.file);
  return { files, models: [...by].map(([id, places]) => ({ ...(/claude/.test(id) ? statusOf(id) : /^gemini-|^text-embedding-004$/.test(id) ? { ...geminiStatus(id, undefined, cloud.has(id)), ...(cloud.has(id) && { place: 'Google Cloud' }) } : live ? asked(id, live) : openaiStatus(id)), places: places.sort((a, b) => test(a) - test(b)) })).sort((a, b) => rank[a.state] - rank[b.state] || b.places.length - a.places.length), ...(unsaid.length ? { unnamed: unsaid } : {}), ...(old.length ? { behind: old.sort((a, b) => test(a) - test(b)) } : {}), ...(first.length ? { first: first.sort((a, b) => test(a) - test(b)) } : {}), ...(settings.length ? { settings: settings.sort((a, b) => test(a) - test(b)) } : {}), ...(unsigned.length ? { unsigned } : {}) };
}
// `just-api models --openrouter`: the names of a project against OpenRouter's public list. The list is loaded; of your files only names that are not on it are asked for.
async function get(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return (await r.json()).data;
}
export async function router({ dir = '.', days, json, docs, fail, log = console.log }) {
  const root = resolve(dir), n = days === undefined ? null : Number(days), base = process.env.OPENROUTER_BASE_URL?.replace(/\/+$/, '');
  if (!existsSync(root) || !statSync(root).isDirectory()) return fail(`There is no folder ${root}.`);
  if (n !== null && !(n >= 0)) return fail('--days takes a number, for example --days 60.');
  let list; try { list = await get(base ? base + '/models' : LIST); } catch (e) { return fail(`Could not read OpenRouter's list of models: ${e.cause?.message || e.message}`); }
  const seen = new Map(), by = new Map(); let files = 0;
  const ask = async id => { if (!seen.has(id)) seen.set(id, await get((base ? base + '/model/' : ONE) + id).catch(() => null)); return seen.get(id); };
  for (const file of filesOf(root)) {
    if (SKIP.test(file) || !(readable(file) || (docs && DOCS.test(file)))) continue;
    const path = join(root, file); let text; try { if (!statSync(path).isFile() || statSync(path).size > 1e6) continue; text = readFileSync(path, 'utf8'); } catch { continue; }
    if (text.includes('\0')) continue;
    files++; const rows = text.split('\n');
    for (const { lines, ...m } of await routerCheck(text, list, ask)) for (const line of lines) if (!/just-api: ok/.test(rows[line - 1])) { if (!by.has(m.id)) by.set(m.id, { ...m, places: [] }); by.get(m.id).places.push({ file, line }); }
  }
  const rank = { gone: 0, ends: 1, on: 2 }, all = [...by.values()].sort((a, b) => rank[a.state] - rank[b.state] || (a.date || '').localeCompare(b.date || '') || b.places.length - a.places.length);
  if (n !== null && all.some(m => m.state === 'gone' || (m.state === 'ends' && m.days <= n))) process.exitCode = 1;
  if (json) return log(JSON.stringify({ files, models: all }, null, 2));
  if (!all.length) return log(`Read ${files} files in ${root}. None of them names a model of OpenRouter, such as openai/gpt-6-luna.`);
  const head = { gone: 'Not on OpenRouter', ends: 'OpenRouter removes it', on: 'On OpenRouter, without an end date' };
  let was; for (const m of all) {
    if (m.state !== was) log(`\n${head[was = m.state]}`);
    const at = m.places.slice(0, 3).map(p => `${p.file}:${p.line}`).join(', '), more = m.places.length - 3;
    const next = [...(m.paid ? [`${m.paid.id} (${m.paid.price})`] : []), ...(m.instead || []).map(i => `${i.id} (${i.price}${i.without.length ? `, does not list ${i.without.join(', ')}` : ''})`)];
    log(`  ${m.id}${m.date ? ` on ${day(m.date)}` : ''}${m.follows ? `, today ${m.follows}` : ''}${m.home ? `\n      OpenAI itself ${m.home.state === 'off' ? 'switched it off' : 'switches it off'} on ${day(m.home.date)}. OpenRouter gives no date.` : ''}${next.length ? `\n      Candidates: ${next.join(' or ')}` : ''}\n      ${at}${more > 0 ? ` and ${more} more` : ''}`);
  }
  log(`\nRead ${files} files and OpenRouter's list of ${list.length} models. Prices: dollars for a million tokens in and out.
A name in your code can also belong to another service, such as Hugging Face. A line with "just-api: ok" is left out.
Does your agent work as well on another model? just-api run --from openrouter:<old> --to openrouter:<new>`);
}
// OpenAI's list of models, with the end date of each. OpenAI gets the key and nothing of your project.
export async function openaiList(fail) {
  const key = process.env.OPENAI_API_KEY, base = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''), host = new URL(base).host;
  if (!key) return fail('--openai reads the end dates from OpenAI itself. For that it needs your key in OPENAI_API_KEY.');
  let r, data; try { r = await fetch(base + '/models', { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) }); data = r.ok ? (await r.json()).data : null; } catch (e) { return fail(`Could not read the list of models at ${host}: ${e.cause?.message || e.message}`); }
  if (r.status === 401 || r.status === 403) return fail(`${host} answered ${r.status} for the key in OPENAI_API_KEY. A restricted key needs the right to read the list of models.`);
  if (!r.ok || !Array.isArray(data)) return fail(`Could not read the list of models at ${host}: it answered ${r.status}.`);
  if (!data.some(m => m && 'shutdown_date' in m)) return fail(`The list of models at ${host} gives no end dates. --openai works with OpenAI's own address only.`);
  return new Map(data.filter(m => typeof m?.id === 'string').map(m => [m.id, /^\d{4}-\d{2}-\d{2}/.test(m.shutdown_date) ? m.shutdown_date.slice(0, 10) : null]));
}
const HEAD = { off: 'Switched off', wrong: 'No model has this name', unlisted: "Not in OpenAI's list for your key", other: 'Another model answers under this name', soon: 'Will be switched off', unknown: 'Not in our list', on: 'Served' };

export async function models({ dir = '.', days, json, docs, openai, fail, log = console.log }) {
  const root = resolve(dir), n = days === undefined ? null : Number(days);
  if (!existsSync(root) || !statSync(root).isDirectory()) return fail(`There is no folder ${root}.`);
  if (n !== null && !(n >= 0)) return fail('--days takes a number, for example --days 60.');
  const live = openai ? await openaiList(fail) : undefined; if (openai && !live) return;
  const r = modelsOf(root, { docs, live }), late = r.models.filter(m => m.state === 'off' || m.state === 'wrong' || m.state === 'unlisted' || m.state === 'other' || (m.state === 'soon' && n !== null && Date.parse(m.date) - Date.now() <= n * 864e5));
  const quiet = r.unnamed ?? [], due = quiet.filter(u => !u.maybe && (u.state === 'off' || (n !== null && Date.parse(u.date) - Date.now() <= n * 864e5)));
  if (n !== null && (late.length || due.length)) process.exitCode = 1;
  if (json) return log(JSON.stringify(r, null, 2));
  const old = r.behind ?? [], reads = r.first ?? [];
  if (!r.models.length && !quiet.length && !old.length && !reads.length && !r.unsigned) return log(`Read ${r.files} files in ${root}. None of them names a Claude, OpenAI or Gemini model.`);
  if (quiet.length) log('\nNo model named, so the library picks one');
  for (const u of quiet) log(`  ${u.by}, ${u.call}\n      ${u.maybe ? 'If no model is set elsewhere, it' : 'It'} asks for ${u.model}, ${u.state === 'off' ? 'off since' : 'which stops on'} ${day(u.date)}. ${u.newer ? `${u.newer} ` : ''}${u.page ? `A new name alone is refused: ${u.page}` : 'Name a model there, for example gpt-6-luna.'}\n      ${u.places.slice(0, 3).map(p => `${p.file}:${p.line}`).join(', ')}${u.places.length > 3 ? ` and ${u.places.length - 3} more` : ''}`);
  let was; for (const m of r.models) {
    if (m.state !== was) log(`\n${HEAD[was = m.state]}`);
    const at = m.places.slice(0, 3).map(p => `${p.file}:${p.line}`).join(', '), more = m.places.length - 3;
    log(`  ${m.id}${m.state === 'on' && m.place !== 'gateway' ? '' : `\n      ${m.say.replace(/`/g, '')}${m.use && (m.state === 'off' || m.state === 'soon') ? ` Use ${m.use}${m.page ? `, in another way: ${m.page}` : '.'}` : ''}`}\n      ${at}${more > 0 ? ` and ${more} more` : ''}`);
    const g = m.places.filter(p => p.guardrail); if (g.length) log(`      A guardrail asks this model in ${g.slice(0, 3).map(p => `${p.file}:${p.line}`).join(', ')}. When it is off, such a check\n      can let every question through without an error: ${GUARDS}`);
  }
  const bare = r.unsigned ?? [];
  if (bare.length) log(`\nMay lose the signature of Gemini's function calls\n  Since 1 December 2026 Gemini 3 models answer under gemini-2.5-flash and gemini-2.5-pro too. They refuse the request\n  after a tool call when the call comes back without its signature: 400 "missing a thought_signature". ${SIGN}`);
  for (const say of new Set(bare.map(s => s.say))) { const at = bare.filter(s => s.say === say).map(s => `${s.file}:${s.line}`); log(`\n  ${at.slice(0, 5).join(', ')}${at.length > 5 ? ` and ${at.length - 5} more (just-api models --json)` : ''}\n      ${say.replace(/`/g, '')}`); }
  const spot = (r.settings ?? []).filter(s => /absent|address/.test(s.does)), beta = (r.settings ?? []).filter(s => s.does === 'version'), set = (r.settings ?? []).filter(s => !spot.includes(s) && !beta.includes(s));
  if (spot.length) log(`\nGoogle Cloud does not have the new Gemini model there\n  The error is 404 "Publisher model … was not found": ${CLOUDPAGE}`);
  for (const say of new Set(spot.map(s => s.say))) { const at = spot.filter(s => s.say === say).map(s => `${s.file}:${s.line}`); log(`\n  ${at.slice(0, 5).join(', ')}${at.length > 5 ? ` and ${at.length - 5} more (just-api models --json)` : ''}\n      ${say.replace(/`/g, '')}`); }
  if (beta.length) log(`\nOnly on v1beta of the Gemini API\n  With google-genai 3.0 or later the error is 404 "is not found for API version v1": ${VERSION_PAGE}`);
  for (const say of new Set(beta.map(s => s.say))) { const at = beta.filter(s => s.say === say).map(s => `${s.file}:${s.line}`); log(`\n  ${at.slice(0, 5).join(', ')}${at.length > 5 ? ` and ${at.length - 5} more (just-api models --json)` : ''}\n      ${say.replace(/`/g, '')}`); }
  if (set.length) log(`\nSettings that newer Gemini models ignore or refuse\n  Gemini 2.5 took them, and the models that answer in its place do not: ${GEMINI}`);
  for (const say of new Set(set.map(s => s.say))) { const at = set.filter(s => s.say === say).map(s => `${s.file}:${s.line}`); log(`\n  ${at.slice(0, 5).join(', ')}${at.length > 5 ? ` and ${at.length - 5} more (just-api models --json)` : ''}\n      ${say.replace(/`/g, '')}`); }
  if (old.length) log(`\nLooks at the model's name, and knows GPT-5 but not GPT-6\n  With gpt-6-luna such a place sends what an old model takes, for example max_tokens, and the API refuses it.\n  Tools need one more step: ${NAMES}`);
  for (const b of old.slice(0, 12)) log(`\n  ${b.file}:${b.line}\n      ${b.code.slice(0, 200)}${b.fix ? `\n   -> ${b.fix.slice(0, 220)}` : ''}${b.minimal ? '\n      GPT-5.1 and everything after it refuses the effort minimal. Send none there.' : ''}`);
  if (old.length > 12) log(`\n  and ${old.length - 12} more. All of them: just-api models --json`);
  if (reads.length) log(`\nTakes the text from the first item of OpenAI's answer\n  A model that reasons can put its reasoning there. Then the text is empty, or the code stops: ${FIRST_PAGE}`);
  for (const f of reads.slice(0, 12)) log(`\n  ${f.file}:${f.line}\n      ${f.text}`);
  if (reads.length > 12) log(`\n  and ${reads.length - 12} more. All of them: just-api models --json`);
  for (const k of new Set(reads.map(f => `${f.by === 'library' && TEXT_LIB[f.lang] ? 'lib' : 'http'} ${f.lang}`))) { const [by, lang] = k.split(' '), fix = by === 'lib' ? TEXT_LIB[lang] : TEXT_FIX[lang]; if (fix) log(`\n  ${by === 'lib' ? "With OpenAI's library" : 'Over HTTP'}, in ${{ js: 'JavaScript', py: 'Python', php: 'PHP', go: 'Go' }[lang]}:\n${fix.split('\n').map(l => '      ' + l.replace(/\t/g, '  ')).join('\n')}`); }
  log(`\nRead ${r.files} files. ${live ? `OpenAI's dates come from its own list of ${live.size} models, read now with your key. The others are from ${READ}` : `Dates from ${READ}`}, for Gemini from ${GREAD}. For Claude on each platform: https://just-api.ai/claude-model-not-found
For OpenAI, where Azure and gateways can have other dates: https://just-api.ai/gpt-4o-gpt-4-1-shutdown
For Gemini, and for Gemini on Google Cloud: ${GEMINI}
A search by pattern: price lists and comments are found too, and names that your code puts together stay unseen. A line with "just-api: ok" is left out.${docs ? '' : '\nTo read Markdown files too, which your users may copy from: just-api models --docs'}
A new name alone is often not enough. ${late.some(m => /^(gpt-\d|chatgpt|o\d)/.test(m.id)) || r.models.some(m => m.state === 'soon' && /^gpt-4/.test(m.id)) ? 'Let the program write the OpenAI calls for you, with their settings: just-api models --fix\n' : ''}What else to change for Claude: just-api migrate. For OpenAI and Gemini, see the pages above.`);
}
