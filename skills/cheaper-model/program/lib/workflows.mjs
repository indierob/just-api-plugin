// `just-api n8n`: reads n8n workflows from files and writes copies in which the OpenAI models that end are replaced.
// Calls no model, sends nothing, and leaves the originals as they are.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { n8nFix, when } from './n8n.js';

const walk = d => readdirSync(d).sort().flatMap(f => { const p = join(d, f); return f === 'node_modules' || f === 'n8n-repaired' || f.startsWith('.') ? [] : statSync(p).isDirectory() ? walk(p) : p.endsWith('.json') ? [p] : []; });
const text = s => s.replace(/`/g, '');
export function workflows({ paths = [], out = 'n8n-repaired', json, older, now, fail, log = console.log }) {
  const list = paths.length ? paths : ['.'], missing = list.find(p => !existsSync(p));
  if (missing) return fail(`There is no file or folder ${resolve(missing)}.`);
  const target = resolve(out), files = list.flatMap(p => (statSync(p).isDirectory() ? walk(p).map(f => [f, relative(p, f)]) : [[p, relative(dirname(p), p)]])).filter(([f]) => !resolve(f).startsWith(target + '/'));
  const rows = []; let read = 0;
  for (const [file, name] of files) {
    let j; try { j = JSON.parse(readFileSync(file, 'utf8')); } catch { continue; }
    const many = Array.isArray(j), parts = (many ? j : [j]).map(w => ({ w, r: n8nFix(w, now, { older }) })); if (!parts.some(p => p.r)) continue; // "n8n export:workflow --all" writes a list
    read += parts.filter(p => p.r).length;
    const found = parts.flatMap(p => (p.r?.found ?? []).map(x => ({ ...x, workflow: p.w.name }))); if (!found.length) continue;
    let copy = null; if (found.some(x => x.fixed)) { copy = join(target, name); mkdirSync(dirname(copy), { recursive: true }); writeFileSync(copy, JSON.stringify(many ? parts.map(p => p.r?.doc ?? p.w) : parts[0].r.doc, null, 2) + '\n'); }
    rows.push({ file, copy, nodes: found.map(x => ({ workflow: x.workflow, node: x.name, model: x.was ?? null, state: when(x), repaired: !!x.fixed, nameAloneFails: !!x.stops, changes: x.say.map(text) })) });
  }
  if (json) return log(JSON.stringify({ workflows: read, files: rows }, null, 2));
  if (!read) return log(`No n8n workflow in ${files.length} JSON files.`);
  if (!rows.length) return log(`Read ${read} ${read === 1 ? 'workflow' : 'workflows'}. Nothing to change.`);
  for (const r of rows) {
    log(`\n${relative('.', r.file) || r.file}`);
    for (const n of r.nodes) log(`  ${n.repaired ? 'repaired' : 'BY HAND '}  ${n.node}: ${n.model ? `${n.model}, ` : ''}${n.state}${n.changes.map(c => `\n              ${c}`).join('')}`);
    if (r.copy) log(`  -> ${relative('.', r.copy)}`);
  }
  const all = rows.flatMap(r => r.nodes), hand = all.filter(n => !n.repaired).length;
  const many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  log(`\nRead ${many(read, 'workflow')}. ${many(all.length - hand, 'node')} repaired in copies, ${hand} to do by hand. The originals are unchanged.
Import a copy into n8n and run it once before you replace the old one. ${older ? 'These copies are for n8n 1.119 to 2.33.' : 'Extra Body needs n8n 2.34 or newer. For an older one, add --older.'}
What changes and why: https://just-api.ai/n8n-gpt-4o-shutdown
Does the agent still do the right thing afterwards? just-api init --help`);
}
