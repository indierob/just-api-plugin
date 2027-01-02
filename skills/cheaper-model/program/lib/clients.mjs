// `just-api clients`: a folder with one folder for every client. Which AI models end for whom, when and where, and a report for each client.
// Calls no model, sends nothing, and changes none of the files that it reads.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { filesOf } from './migrate.mjs';
import { clientDays, ics } from './calendar.js';
import { clientHtml, clients, csv, FREE_CLIENTS, headOf, overviewHtml, packed, read, wanted } from './clients.js';
import { day } from './openai-models.js';

const walk = (root, d = root) => readdirSync(d, { withFileTypes: true }).flatMap(e => { const p = join(d, e.name), r = relative(root, p); return e.isDirectory() ? (wanted(r + '/a.js') ? walk(root, p) : []) : e.isFile() ? [r] : []; });
// Git's own list for a client's repository, so that ignored files stay out. An ordinary folder is read whole, also where a Git folder above it ignores it.
const inside = d => (existsSync(join(d, '.git')) ? filesOf(d) : walk(d));
const fileName = (name, used) => { const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'client'; let f = base, i = 2; while (used.has(f) || f === 'index') f = `${base}-${i++}`; used.add(f); return f + '.html'; };

export async function reports({ dir = '.', out = 'client-reports', from = '', json, days, licensed, needs, fail, log = console.log }) {
  const root = resolve(dir), target = resolve(out), limit = days === undefined ? null : Number(days);
  if (!existsSync(root) || !statSync(root).isDirectory()) return fail(`There is no folder ${root}.`);
  if (limit !== null && !(limit >= 0)) return fail('--days takes a number, for example --days 60.');
  const found = [];
  for (const e of readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.') || resolve(root, e.name) === target) continue;
    for (const path of (e.isDirectory() ? inside(join(root, e.name)).map(f => `${e.name}/${f}`) : e.isFile() ? [e.name] : []).map(p => p.replace(/\\/g, '/')).filter(wanted)) {
      const full = join(root, path); let body; try { const s = statSync(full); if (!s.isFile() || s.size > 3e7) continue; body = readFileSync(full); } catch { continue; }
      found.push({ path, items: await read(path, packed(path) ? body : body.toString('utf8')) });
    }
  }
  const all = clients(found), hit = all.filter(c => c.rows.length); let open = hit;
  if (!all.length) return fail(`No files to read in ${root}. Put a folder for each client there, with their code, or with files exported from n8n, Make, Zapier, Flowise or Dify.`);
  let l; if (hit.length > FREE_CLIENTS) { l = await licensed(); if (!l.ok) open = hit.slice(0, FREE_CLIENTS); }
  const soon = d => d && limit !== null && Date.parse(d) - Date.now() <= limit * 864e5; if (limit !== null && hit.some(c => c.off || soon(c.next))) process.exitCode = 1;
  if (json) return log(JSON.stringify({ clients: all.map(c => ({ client: c.name, files: c.files, first_day: c.first, off: c.off, ends_later: c.soon, to_look_at: c.look, ...(open.includes(c) ? { places: c.rows } : c.rows.length ? { places: null } : {}) })), ...(open.length < hit.length && { note: `The places of ${hit.length - open.length} clients ${needs(l)}` }) }, null, 2));
  const wide = Math.min(34, Math.max(...all.map(c => c.name.length)) + 2);
  log(''); for (const c of all) log(`  ${c.name.padEnd(wide)}${headOf(c)}`);
  if (!hit.length) return log(`\nRead ${found.length} files of ${all.length} clients. None of them names an AI model that ends.`);
  const used = new Set(), names = new Map(open.map(c => [c, fileName(c.name, used)])); mkdirSync(target, { recursive: true });
  for (const [c, f] of names) writeFileSync(join(target, f), clientHtml(c, { from }));
  writeFileSync(join(target, 'index.html'), overviewHtml(all, { from, file: c => names.get(c) ?? null })); writeFileSync(join(target, 'places.csv'), csv(open));
  const ends = clientDays(open); if (ends.length) writeFileSync(join(target, 'days.ics'), ics(ends, { name: 'AI models of our clients that end' }));
  const next = hit.map(c => c.next).filter(Boolean).sort()[0], n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`, at = relative('.', target) || '.';
  log(`\nRead ${n(found.length, 'file')} of ${n(all.length, 'client')}.${next ? ` The next day on which something stops: ${day(next)}.` : ''}
Written to ${at}: index.html with all clients, ${n(open.length, 'report')} to pass on, ${open.length === 1 ? 'about that client only' : 'each about one client only'}, places.csv${ends.length ? ' and days.ics for your calendar' : ''}.`);
  if (open.length < hit.length) log(`The reports for the other ${hit.length - open.length} ${l.why ? `(${l.why}) ` : ''}${needs(l)}`);
  log(`\nThe corrections themselves: just-api models <folder> --fix for code, just-api n8n <folder> for n8n. In Make and Zapier you change the fields by hand.
Your name at the top of the reports: --from "Your agency"`);
}
