// `just-api migrate`: the lines of a project that the current Claude models refuse, and models that are switched off.
// Reads files on this machine. Calls no model, sends nothing, changes nothing.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { newestOf, scanCode, TARGETS } from './move.js';

const KINDS = new Set('.py .ipynb .js .jsx .ts .tsx .mjs .cjs .mts .cts .vue .svelte .go .rb .java .kt .kts .scala .cs .php .rs .swift .ex .exs .dart .sh .json .jsonc .yaml .yml .toml .tf .ini .cfg .conf .env .properties'.split(' '));
export const SKIP = /(^|[\\/])(node_modules|vendor|dist|build|\.next|\.venv|venv|site-packages|__pycache__|\.git)([\\/]|$)|\.min\.js$|(^|[\\/])(package-lock|composer\.lock|pnpm-lock)/;
const MAX = 1e6;
export const readable = f => KINDS.has(extname(f).toLowerCase()) || /(^|[\\/])\.env/.test(f);

export function filesOf(dir) { // Git's own list where there is one, so that ignored files stay out.
  try { return execFileSync('git', ['-C', dir, 'ls-files', '-co', '--exclude-standard', '-z'], { maxBuffer: 1e9, stdio: ['ignore', 'pipe', 'ignore'] }).toString().split('\0').filter(Boolean); } catch { }
  const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => { const p = join(d, e.name), r = relative(dir, p); return SKIP.test(r) ? [] : e.isDirectory() ? walk(p) : e.isFile() ? [r] : []; });
  return walk(dir);
}
const parts = (file, text) => { // A notebook is JSON with the code in it, cell by cell.
  if (!file.endsWith('.ipynb')) return [{ text }];
  try { return JSON.parse(text).cells.flatMap((c, i) => (c.cell_type === 'code' ? [{ cell: i + 1, text: [].concat(c.source).join('') }] : [])); } catch { return [{ text }]; }
};
export function scanFolder(dir, target) {
  const read = [], ids = new Set();
  for (const file of filesOf(dir)) {
    if (SKIP.test(file) || !readable(file)) continue;
    const path = join(dir, file); let text; try { if (!statSync(path).isFile() || statSync(path).size > MAX) continue; text = readFileSync(path, 'utf8'); } catch { continue; }
    if (text.includes('\0')) continue;
    read.push({ file, text });
    for (const m of text.match(/claude-[\w.-]+/g) || []) { const t = newestOf(m); if (t) ids.add(t); }
  }
  const small = ids.size === 1 && ids.has('claude-haiku-5-5') ? 'claude-haiku-5-5' : undefined, out = [];
  for (const { file, text } of read) {
    if (!/claude|anthropic/i.test(text)) continue; // "temperature" in a weather app is none of our business.
    const found = parts(file, text).flatMap(p => scanCode(p.text, target ?? (newestOf((p.text.match(/claude-[\w.-]+/) || [])[0]) ? undefined : small)).found.map(f => ({ ...(p.cell && { cell: p.cell }), ...f })));
    if (found.length) out.push({ file, found });
  }
  return { files: read.length, places: out.reduce((n, f) => n + f.found.length, 0), results: out };
}
const text = s => s.replace(/\[([^\]]+)\]\((https:[^)]+)\)/g, '$1 ($2)').replace(/`/g, '');

export function migrate({ dir = '.', to, json, fail, log = console.log }) {
  const target = to && Object.keys(TARGETS).find(t => t === to || t === 'claude-' + to || t.split('-')[1] === to);
  if (to && !target) return fail(`--to can be ${Object.keys(TARGETS).join(', ')}.`);
  const root = resolve(dir); if (!existsSync(root) || !statSync(root).isDirectory()) return fail(`There is no folder ${root}.`);
  const r = scanFolder(root, target);
  if (json) return log(JSON.stringify({ target: target || 'newest of the same family', ...r }, null, 2));
  if (!r.places) return log(`Read ${r.files} files in ${root}. Found no Claude model that is behind${target ? '' : ' its family'}, and no setting that the current ones refuse.`);
  const all = r.results.flatMap(f => f.found.map(x => ({ ...x, file: f.file }))), count = k => all.filter(x => x.kind === k).length, s = n => (n === 1 ? '' : 's');
  for (const f of r.results) {
    const now = f.found.filter(x => x.kind !== 'newer'); if (!now.length) continue;
    log(`\n${f.file}`); for (const x of now) log(`  ${x.cell ? `cell ${x.cell}, ` : ''}line ${x.line}: ${x.found}\n      ${text(x.do)}`);
  }
  const newer = new Map(); // These models still run, so one line for each is enough.
  for (const x of all.filter(x => x.kind === 'newer')) { const k = `${x.found} -> ${x.use || TARGETS[target || newestOf(x.found)]}`, v = newer.get(k) || { n: 0, files: new Set() }; v.n++; v.files.add(x.file); newer.set(k, v); }
  if (newer.size) { log(`\n${target ? 'Other models in your code' : 'Models with a newer version'}`); for (const [k, v] of [...newer].sort((a, b) => b[1].n - a[1].n)) log(`  ${k}: ${v.n} time${s(v.n)}, ${v.files.size === 1 ? [...v.files][0] : v.files.size + ' files'}`); }
  const settings = count('setting'), ended = count('ended'), py = count('package');
  log(`\nRead ${r.files} files: ${settings} setting${s(settings)} to look at, ${ended} time${s(ended)} a model that is switched off or has a date, ${count('newer')} with a newer version${py ? `, ${py} time${s(py)} something that the Python package anthropic no longer takes` : ''}. Nothing was changed.
A search by pattern: some hits will be harmless, and values that your code puts together elsewhere stay unseen.
To convert a request: https://just-api.ai/claude-request-converter
To see if your agent still does its tasks after the move: just-api run --from <old model> --to <new model>`);
}
