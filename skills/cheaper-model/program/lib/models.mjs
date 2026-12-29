// `just-api models`: every Claude and OpenAI model that a project names, and until when it is served.
// Reads files on this machine. Calls no model, sends nothing, changes nothing.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { filesOf, readable, SKIP } from './migrate.mjs';
import { modelsIn, READ, statusOf } from './status.js';
import { day, openaiIn, openaiStatus, unnamed } from './openai-models.js';

const TESTS = /(^|\/)(__tests__|tests?|spec|fixtures|docs|examples?)\/|[._](test|spec)\.|\.(mdx?|rst)$/i; // These come last in the list of places.
const DOCS = /\.(mdx?|rst)$/i;
export function modelsOf(dir, { docs = false } = {}) { // [{ id, state, …, places: [{ file, line }] }]
  const by = new Map(), quiet = new Map(); let files = 0, chosen = false;
  for (const file of filesOf(dir)) {
    if (SKIP.test(file) || !(readable(file) || (docs && DOCS.test(file)))) continue;
    const path = join(dir, file); let text; try { if (!statSync(path).isFile() || statSync(path).size > 1e6) continue; text = readFileSync(path, 'utf8'); } catch { continue; }
    if (text.includes('\0')) continue;
    files++; const rows = text.split('\n');
    if (/\bSettings\.llm\s*=/.test(text)) chosen = true; // LlamaIndex: one line in one file sets the model for all
    for (const u of unnamed(text)) for (const line of u.lines) if (!/just-api: ok/.test(rows[line - 1])) { const k = u.by + u.call; if (!quiet.has(k)) quiet.set(k, { by: u.by, call: u.call, model: u.model, state: u.state, date: u.date, ...(u.maybe ? { maybe: true } : {}), places: [] }); quiet.get(k).places.push({ file, line }); }
    if (!/claude-|gpt-|dall-e|whisper-1|tts-1|\bo[134]\b/.test(text)) continue;
    for (const m of [...modelsIn(text), ...openaiIn(text)]) for (const line of m.lines) if (!/just-api: ok/.test(rows[line - 1])) { if (!by.has(m.id)) by.set(m.id, []); by.get(m.id).push({ file, line }); }
  }
  const unsaid = [...quiet.values()].filter(u => !u.maybe || !chosen);
  const rank = { off: 0, wrong: 1, soon: 2, unknown: 3, on: 4 }, test = p => TESTS.test(p.file);
  return { files, models: [...by].map(([id, places]) => ({ ...(/claude/.test(id) ? statusOf(id) : openaiStatus(id)), places: places.sort((a, b) => test(a) - test(b)) })).sort((a, b) => rank[a.state] - rank[b.state] || b.places.length - a.places.length), ...(unsaid.length ? { unnamed: unsaid } : {}) };
}
const HEAD = { off: 'Switched off', wrong: 'No model has this name', soon: 'Will be switched off', unknown: 'Not in our list', on: 'Served' };

export function models({ dir = '.', days, json, docs, fail, log = console.log }) {
  const root = resolve(dir), n = days === undefined ? null : Number(days);
  if (!existsSync(root) || !statSync(root).isDirectory()) return fail(`There is no folder ${root}.`);
  if (n !== null && !(n >= 0)) return fail('--days takes a number, for example --days 60.');
  const r = modelsOf(root, { docs }), late = r.models.filter(m => m.state === 'off' || m.state === 'wrong' || (m.state === 'soon' && n !== null && Date.parse(m.date) - Date.now() <= n * 864e5));
  const quiet = r.unnamed ?? [], due = quiet.filter(u => !u.maybe && (u.state === 'off' || (n !== null && Date.parse(u.date) - Date.now() <= n * 864e5)));
  if (n !== null && (late.length || due.length)) process.exitCode = 1;
  if (json) return log(JSON.stringify(r, null, 2));
  if (!r.models.length && !quiet.length) return log(`Read ${r.files} files in ${root}. None of them names a Claude or OpenAI model.`);
  if (quiet.length) log('\nNo model named, so the library picks one');
  for (const u of quiet) log(`  ${u.by}, ${u.call}\n      ${u.maybe ? 'If no model is set elsewhere, it' : 'It'} asks for ${u.model}, ${u.state === 'off' ? 'off since' : 'which stops on'} ${day(u.date)}. Name a model there, for example gpt-6-luna.\n      ${u.places.slice(0, 3).map(p => `${p.file}:${p.line}`).join(', ')}${u.places.length > 3 ? ` and ${u.places.length - 3} more` : ''}`);
  let was; for (const m of r.models) {
    if (m.state !== was) log(`\n${HEAD[was = m.state]}`);
    const at = m.places.slice(0, 3).map(p => `${p.file}:${p.line}`).join(', '), more = m.places.length - 3;
    log(`  ${m.id}${m.state === 'on' && m.place !== 'gateway' ? '' : `\n      ${m.say.replace(/`/g, '')}${m.use && (m.state === 'off' || m.state === 'soon') ? ` Use ${m.use}.` : ''}`}\n      ${at}${more > 0 ? ` and ${more} more` : ''}`);
  }
  log(`\nRead ${r.files} files. Dates from ${READ}. For Claude on each platform: https://just-api.ai/claude-model-not-found
For OpenAI, where Azure and gateways can have other dates: https://just-api.ai/gpt-4o-gpt-4-1-shutdown
A search by pattern: price lists and comments are found too, and names that your code puts together stay unseen. A line with "just-api: ok" is left out.${docs ? '' : '\nTo read Markdown files too, which your users may copy from: just-api models --docs'}
A new name alone is often not enough. What else to change for Claude: just-api migrate. For OpenAI, see the page above.`);
}
