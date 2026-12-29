// `just-api n8n`: reads n8n workflows from files and writes copies in which the OpenAI models that end are replaced.
// Calls no model, sends nothing, and leaves the originals as they are.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { n8nFix, when } from './n8n.js';
import { calendarFix } from './n8n-calendar.js';

const walk = d => readdirSync(d).sort().flatMap(f => { const p = join(d, f); return f === 'node_modules' || f === 'n8n-repaired' || f.startsWith('.') ? [] : statSync(p).isDirectory() ? walk(p) : p.endsWith('.json') ? [p] : []; });
const text = s => s.replace(/`/g, '');
// The same shape for the second question, `--calendar`: where can an agent book over an appointment?
const booking = w => { const r = Array.isArray(w?.nodes) ? calendarFix(w) : null; return r && { doc: r.doc, found: r.found.map(f => ({ name: f.node || 'Workflow', title: f.title, say: [f.text], fixed: f.fixed })) }; };
export function workflows({ paths = [], out = 'n8n-repaired', json, older, calendar, now, fail, log = console.log }) {
  const list = paths.length ? paths : ['.'], missing = list.find(p => !existsSync(p));
  if (missing) return fail(`There is no file or folder ${resolve(missing)}.`);
  const target = resolve(out), files = list.flatMap(p => (statSync(p).isDirectory() ? walk(p).map(f => [f, relative(p, f)]) : [[p, relative(dirname(p), p)]])).filter(([f]) => !resolve(f).startsWith(target + '/'));
  const rows = []; let read = 0;
  for (const [file, name] of files) {
    let j; try { j = JSON.parse(readFileSync(file, 'utf8')); } catch { continue; }
    const many = Array.isArray(j), parts = (many ? j : [j]).map(w => ({ w, r: calendar ? booking(w) : n8nFix(w, now, { older }) })); if (!parts.some(p => p.r)) continue; // "n8n export:workflow --all" writes a list
    read += parts.filter(p => p.r).length;
    const found = parts.flatMap(p => (p.r?.found ?? []).map(x => ({ ...x, workflow: p.w.name }))); if (!found.length) continue;
    let copy = null; if (found.some(x => x.fixed)) { copy = join(target, name); mkdirSync(dirname(copy), { recursive: true }); writeFileSync(copy, JSON.stringify(many ? parts.map(p => p.r?.doc ?? p.w) : parts[0].r.doc, null, 2) + '\n'); }
    const quiet = parts.flatMap(p => (p.r?.quiet ?? []).map(q => ({ workflow: p.w.name, node: q.name, what: text(q.say) })));
    rows.push({ file, copy, ...(quiet.length && { hidesErrors: quiet }), nodes: found.map(x => ({ workflow: x.workflow, node: x.name, model: x.was ?? null, state: x.title ?? when(x), repaired: !!x.fixed, ...(!calendar && { nameAloneFails: !!x.stops }), changes: x.say.map(text) })) });
  }
  if (json) return log(JSON.stringify({ workflows: read, files: rows }, null, 2));
  if (!read) return log(`No n8n workflow in ${files.length} JSON files.`);
  if (!rows.length) return log(`Read ${read} ${read === 1 ? 'workflow' : 'workflows'}. Nothing to change.`);
  for (const r of rows) {
    log(`\n${relative('.', r.file) || r.file}`);
    for (const n of r.nodes) log(`  ${n.repaired ? 'repaired' : 'BY HAND '}  ${n.node}: ${n.model ? `${n.model}, ` : ''}${n.state}${n.changes.map(c => `\n              ${c}`).join('')}`);
    for (const q of r.hidesErrors ?? []) log(`  HIDDEN    ${q.node}: ${q.what}\n              Settings, On Error: Stop Workflow. Or connect the error output to a step that tells you.`);
    if (r.copy) log(`  -> ${relative('.', r.copy)}`);
  }
  const all = rows.flatMap(r => r.nodes), hand = all.filter(n => !n.repaired).length;
  const many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (calendar) return log(`\nRead ${many(read, 'workflow')}. ${many(all.length - hand, 'place')} repaired in copies, ${hand} to look at by hand. The originals are unchanged.
Import a copy into n8n and try it on a test calendar before you replace the old one.
What each of these does, and a workflow that cannot book over an appointment: https://just-api.ai/ai-agent-double-booking`);
  log(`\nRead ${many(read, 'workflow')}. ${many(all.length - hand, 'node')} repaired in copies, ${hand} to do by hand. The originals are unchanged.
Import a copy into n8n and run it once before you replace the old one. ${older ? 'These copies are for n8n 1.119 to 2.33.' : 'Extra Body needs n8n 2.34 or newer. For an older one, add --older.'}
What changes and why: https://just-api.ai/n8n-gpt-4o-shutdown
Does the agent still do the right thing afterwards? just-api init --help`);
}
