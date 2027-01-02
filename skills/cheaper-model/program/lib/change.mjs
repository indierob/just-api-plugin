// `just-api models --fix`: writes the next OpenAI model into the code, together with the settings that it needs. Calls no model, sends nothing.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { filesOf, readable, SKIP } from './migrate.mjs';
import { changeCode, kindOf } from './change-code.js';
import { openaiIn } from './openai-models.js';
import { FIRST_PAGE, firstItem } from './first-item.js';

export const FREE_FILES = 5;
const PINS = /(^|\/)(requirements[\w.-]*\.(txt|in)|constraints[\w.-]*\.txt|pyproject\.toml|Pipfile|setup\.(py|cfg)|environment\.ya?ml)$/i;
const num = v => v.split('.').map(Number), less = (a, b) => { const x = num(a), y = num(b); for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0); return false; };
// openai 1.45.0 is the first release with max_completion_tokens, 1.58.0 the first with reasoning_effort, 1.66.0 the first with the Responses API. Before 1.0 every setting is passed on.
export function pinned(text) { // the newest release of a library that a requirements file allows, where that is too old
  const out = []; text.split('\n').forEach((row, i) => { const m = /^\s*["']?(openai|langchain-openai)["']?\s*(?:\[[^\]]*\])?\s*(?:=\s*["'{]?(?:\s*version\s*=\s*["'])?)?\s*(==|<=?|~=|\^|=|)\s*v?(\d+\.\d+(?:\.\d+)?)/.exec(row.replace(/^\s*-\s+/, '')); if (!m || /^\s*[#;]/.test(row)) return;
    const [, name, sign, v] = m; if (sign === '' && !/=\s*["']/.test(row)) return; if (sign === '~=' && num(v).length < 3) return; if (sign === '^' && num(v)[0] > 0) return;
    if (name === 'openai' && !less(v, '1.0.0') && less(v, '1.58.0')) out.push({ line: i + 1, say: `openai ${v} does not know \`reasoning_effort\`. It needs 1.58.0 or later.` });
    if (name === 'langchain-openai' && less(v, '0.3.0')) out.push({ line: i + 1, say: `langchain-openai ${v} still sends \`max_tokens\`, which the new model refuses. 0.3.12 and later send the new name.` }); });
  return out;
}
export function changesOf(dir, { files = filesOf(dir) } = {}) {
  const out = [], pins = [], others = []; let read = 0;
  for (const file of files) { if (SKIP.test(file)) continue; const kind = kindOf(file), pin = PINS.test(file); if (!kind && !pin && !readable(file)) continue;
    const path = join(dir, file); let text; try { const s = statSync(path); if (!s.isFile() || s.size > (kind === 'ipynb' ? 3e7 : 1e6)) continue; text = readFileSync(path, 'utf8'); } catch { continue; }
    if (text.includes('\0') || text.includes('\ufffd')) continue; read++;
    if (pin) for (const p of pinned(text)) pins.push({ file, ...p });
    if (!/gpt-|["'`]o[134]|ChatOpenAI/.test(text)) continue;
    if (!kind) { const m = openaiIn(text).filter(x => ['off', 'soon'].includes(x.state) && /^(gpt-\d|chatgpt|o\d)/.test(x.id) && !/realtime|audio|transcribe|tts|image/.test(x.id)); if (m.length) others.push({ file, line: Math.min(...m.flatMap(x => x.lines)), models: m.map(x => x.id) }); continue; }
    const r = changeCode(text, kind); if (r.done.length || r.left.length) out.push({ file, done: r.done, left: r.left, ...(r.done.length && { text: r.text }), ...(r.done.length && kind !== 'ipynb' && firstItem(text, file).length && { reads: firstItem(text, file).map(f => f.line) }) }); }
  // Only the requirements that stand above a file that changes.
  const under = f => { const d = dirname(f); return out.some(x => x.done.length && (d === '.' || x.file.startsWith(d + '/'))); };
  return { read, files: out, pins: pins.filter(p => under(p.file)), others };
}
const say = s => s.replace(/`/g, ''), SHOWN = 20;
const short = c => { let m; return (m = /reasoning effort is `(\w+)`/.exec(c)) ? `reasoning effort ${m[1]}` : /`max_tokens` is now/.test(c) ? 'max_completion_tokens' : (m = /^Gone.*: (.*)\.$/.exec(c)) ? `without ${say(m[1])}` : /named no model/.test(c) ? 'the call named no model' : ''; };
export async function change({ dir = '.', write, json, licensed, needs, fail, log = console.log }) {
  const root = resolve(dir); if (!existsSync(root) || !statSync(root).isDirectory()) return fail(`There is no folder ${root}.`);
  const r = changesOf(root), fix = r.files.filter(f => f.done.length), calls = fix.reduce((n, f) => n + f.done.length, 0), n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
  let allowed = fix.length, l; if (write && fix.length > FREE_FILES) { l = await licensed(); if (!l.ok) allowed = FREE_FILES; }
  if (write) for (const f of fix.slice(0, allowed)) { writeFileSync(join(root, f.file), f.text); f.written = true; }
  if (json) return log(JSON.stringify({ read: r.read, files: r.files.map(({ text, ...f }) => f), requirements: r.pins, others: r.others }, null, 2));
  const place = (f, x) => `${f.file}:${x.cell ? `cell ${x.cell}, line ` : ''}${x.line}`;
  const show = write ? fix.slice(0, allowed) : fix, look = new Map();
  for (const f of show.slice(0, SHOWN)) { log(`\n${f.file}`); for (const d of f.done) log(`  ${d.cell ? `cell ${d.cell}, ` : ''}line ${d.line}: ${[`${d.model} -> ${d.to}`, ...d.changes.map(short).filter(Boolean)].join(', ')}`); }
  if (show.length > SHOWN) log(`\nand ${n(show.length - SHOWN, 'more file')}. All of them: just-api models --fix --json`);
  for (const f of show) for (const d of f.done) for (const c of d.notes) { if (!look.has(c)) look.set(c, []); look.get(c).push(place(f, d)); }
  if (look.size) log('\nLook at these yourself');
  for (const [w, at] of [...look].sort((a, b) => b[1].length - a[1].length).slice(0, 12)) log(`  ${say(w)}\n      ${at.slice(0, 4).join(', ')}${at.length > 4 ? ` and ${at.length - 4} more` : ''}`);
  const left = r.files.flatMap(f => f.left.map(x => ({ ...x, at: place(f, x) }))), why = new Map(); for (const x of left) { if (!why.has(x.why)) why.set(x.why, []); why.get(x.why).push(x.at); }
  const reads = show.filter(f => f.reads);
  if (reads.length) log(`\nChange this by hand: the text of the answer\n  The code takes it from the first item. A model that reasons can put its reasoning there, and then the text is missing.\n      ${reads.slice(0, 6).map(f => `${f.file}:${f.reads[0]}`).join(', ')}${reads.length > 6 ? ` and ${n(reads.length - 6, 'more file')}` : ''}\n  The repair: just-api models, or ${FIRST_PAGE}`);
  if (left.length) log('\nLeft as it is');
  for (const [w, at] of [...why].sort((a, b) => b[1].length - a[1].length).slice(0, 12)) log(`  ${say(w)}\n      ${at.slice(0, 4).join(', ')}${at.length > 4 ? ` and ${at.length - 4} more` : ''}`);
  if (why.size > 12) log(`  and ${why.size - 12} more reasons. All of them: just-api models --fix --json`);
  if (r.others.length) log(`\nNames in files that this command does not write to\n      ${r.others.slice(0, 5).map(o => `${o.file}:${o.line}`).join(', ')}${r.others.length > 5 ? ` and ${r.others.length - 5} more` : ''}\n  It reads Python, JavaScript, TypeScript and notebooks. In a settings file, change the name together with the code that uses it.`);
  if (r.pins.length) log('\nThe library is too old for the new settings'); for (const p of r.pins) log(`  ${p.file}:${p.line}\n      ${say(p.say)}`);
  if (!fix.length) return log(`\nRead ${n(r.read, 'file')} in ${root}. ${left.length || r.others.length ? 'Nothing that can be corrected without a look by hand.' : 'No call to an OpenAI model that is off or ends soon.'}`);
  const git = (() => { try { execFileSync('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { stdio: 'ignore' }); return true; } catch { return false; } })();
  if (!write) return log(`\n${n(calls, 'call')} in ${n(fix.length, 'file')} can be corrected. Nothing is written yet.
Write it into the files: just-api models${dir === '.' ? '' : ' ' + dir} --fix --write${git ? '\nThen look at it with git diff.' : '\nThis folder is not in Git. Make a copy first.'}${fix.length > FREE_FILES ? `\nWithout a license it writes ${FREE_FILES} files at a time.` : ''}`);
  log(`\nWritten: ${n(fix.slice(0, allowed).reduce((k, f) => k + f.done.length, 0), 'call')} in ${n(allowed, 'file')}.${git ? ' Look at it with git diff.' : ''}`);
  if (allowed < fix.length) log(`The other ${n(fix.length - allowed, 'file')} ${l.why ? `(${l.why}) ` : ''}${needs(l)}`);
  log(`The new model gives other answers, also with the same settings. Compare them before your users do: https://just-api.ai/save-gpt-4o-answers`);
}
