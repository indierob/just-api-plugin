// One folder for every client, with what an agency runs for them: code, n8n workflows, and files exported from Make, Zapier, Flowise and Dify, WordPress plugins as .zip.
// Says for each client which AI models end, when, where they stand and what to do, and writes that as a report to pass on.
// Used by /ai-agency-client-check in the browser and by `just-api clients`. Calls no model, sends nothing, changes nothing.
import { day, openaiIn, unnamed, READ } from './openai-models.js';
import { modelsIn } from './status.js';
import { geminiCheck, READ as GREAD } from './gemini-models.js';
import { n8nFix } from './n8n.js';
import { platformFile } from './platform-file.js';
import { codeOf, readPlugin } from './wordpress-plugin.js';
import { appYaml } from './dify-app.js';

export const FREE_CLIENTS = 2;
const KINDS = /\.(py|ipynb|jsx?|tsx?|mjs|cjs|mts|cts|vue|svelte|go|rb|java|kts?|scala|cs|php|rs|swift|exs?|dart|sh|jsonc?|ya?ml|toml|tf|ini|cfg|conf|properties|zip|ifpkg)$/i, ENV = /(^|\/)\.env[^/]*$/;
const SKIP = /(^|\/)(node_modules|vendor|dist|build|\.next|\.venv|venv|site-packages|__pycache__|\.git|n8n-repaired|client-reports)(\/|$)|\.min\.js$|(^|\/)(package-lock|composer\.lock|pnpm-lock)/;
const TESTS = /(^|\/)(__tests__|tests?|spec|fixtures|docs|examples?)\/|[._](test|spec)\./i, REMARK = /^\s*(\/\/|\*|\/\*|#(?!!)|<!--)/;
/** Is it read as bytes? WordPress plugins and packages of Dify */
export const packed = path => /\.(zip|ifpkg)$/i.test(path);
export const wanted = path => (KINDS.test(path) || ENV.test(path)) && !SKIP.test(path);
/** Whose file is it? The first folder is the client. A file that lies beside the folders is a client of its own, by its name. */
export const clientOf = path => (path.includes('/') ? path.slice(0, path.indexOf('/')) : path.replace(/(\.blueprint)?\.[a-z0-9]+$/i, '') || path);

const plain = s => String(s).replace(/`/g, '').replace(/^The repaired file asks for (.+)\.$/, 'Choose $1.'), list = x => [].concat(x ?? []).map(plain);
const parse = text => { try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return null; } };
const named = m => ({ model: m.id, state: m.state === 'off' || m.state === 'soon' ? m.state : 'look', date: m.state === 'other' ? null : m.date ?? null, do: list([m.say, ...(m.use && m.state !== 'on' && !m.page ? [`Use ${m.use}.`] : []), ...(m.page ? [`How: ${m.page}`] : [])]) });
const ends = m => ['off', 'soon', 'other', 'wrong'].includes(m.state);
const gemini = (text, now) => (/gemini-|text-embedding-004/.test(text) ? geminiCheck(text, now).models : []), claude = (text, now) => (text.includes('claude-') ? modelsIn(text, now) : []);

// The readers for exported files know OpenAI. Models of Anthropic and Google in the same file are found here, with the step that they stand in.
function* strings(x, step = null) {
  if (typeof x === 'string') { if (/claude-|gemini-/.test(x)) { const inner = /^\s*[[{]/.test(x) ? parse(x) : null; if (inner) yield* strings(inner, step); else yield [step, x]; } return; }
  if (Array.isArray(x)) { for (const v of x) yield* strings(v, step); return; }
  if (!x || typeof x !== 'object') return;
  const own = typeof x.module === 'string' ? x.metadata?.designer?.name || `module ${x.id}` : typeof x.selected_api === 'string' ? x.title || `step ${x.id}` : typeof x.type === 'string' && typeof x.name === 'string' && ('parameters' in x || 'typeVersion' in x) ? x.name : typeof x.data?.label === 'string' ? x.data.label : step;
  for (const v of Object.values(x)) yield* strings(v, own);
}
function rest(doc, flow, file, tool, now) {
  const out = new Map();
  for (const [step, text] of strings(doc)) for (const m of [...claude(text, now), ...gemini(text, now)]) if (ends(m)) out.set(`${step}|${m.id}`, { tool, file, flow, step, ...named(m) });
  return [...out.values()];
}

// A plugin names the models of its menu, and the site has chosen one of them. Only where every one of them ends do we know that the plugin stops.
const UPDATE = 'Install the newest version of the plugin. If it still has no other model, choose another plugin or ask its maker.', CHOSEN = 'Look at the settings of the plugin on the site. If one of these is chosen there, choose another.';
function plugin(files, now) {
  const r = readPlugin(files, now), out = [], row = (models, state, date, todo) => out.push({ model: models.slice(0, 4).map(m => m.id).join(', ') + (models.length > 4 ? ` and ${models.length - 4} more` : ''), state, date, places: models.slice(0, 4).map(m => `${m.places[0].file}:${m.places[0].line}`), do: todo });
  const old = r.models.filter(m => m.kind === 'text' && (m.state === 'off' || m.state === 'soon')), last = old.map(m => m.date).sort().at(-1);
  if (r.verdict === 'gone' || r.verdict === 'stops') row(old, r.verdict === 'gone' ? 'off' : 'soon', last, [`Every OpenAI model for text that this plugin names is off${r.verdict === 'gone' ? '' : ' by then'}.${r.lists || r.typed ? ' It lets you choose others in its settings: choose gpt-6-luna there.' : ''}`, UPDATE]);
  else if (old.length) row(old, 'look', null, [`${old.length} of the ${r.models.filter(m => m.kind === 'text').length + r.newer.length} OpenAI models that this plugin names for text are off or have an end date.`, CHOSEN]);
  for (const [by, o] of [['Claude', r.claude], ['Gemini', r.gemini]]) { const gone = (o?.models ?? []).filter(m => m.state !== 'on' && m.state !== 'unknown' && m.state !== 'other'); if (!gone.length) continue;
    if (o.gone && !o.lists) row(gone, 'off', gone.map(m => m.date).filter(Boolean).sort().at(-1) ?? null, [`Every ${by} model that this plugin names is off.`, UPDATE]); else row(gone, 'look', null, [`Some of the ${by} models that this plugin names are off or have an end date.`, CHOSEN]); }
  return out;
}

/** read(path, content) -> what one file asks for: [{ tool, file, flow, step, lines, model, state: 'off' | 'soon' | 'look', date, do, aside }]. `content` is text, or bytes where packed(path). */
export async function read(path, content, now = Date.now()) {
  const file = path.includes('/') ? path.slice(path.indexOf('/') + 1) : path, aside = TESTS.test('/' + file) || undefined;
  if (/\.zip$/i.test(path)) {
    let files; try { files = await codeOf(content); } catch { return []; }
    const title = f => /^[\s*#/]*Plugin Name:\s*(.+)$/m.exec(f.text)?.[1].trim(), head = files.filter(f => f.name.split('/').length < 3).map(title).find(Boolean) ?? files.map(title).find(Boolean); if (!head) return [];
    return plugin(files, now).map(r => ({ tool: 'WordPress plugin', file, flow: plain(head), step: null, ...r }));
  }
  if (/\.ifpkg$/i.test(path)) { try { content = await appYaml(content); } catch { return []; } }
  const text = typeof content === 'string' ? content : new TextDecoder().decode(content); if (text.includes('\0')) return [];
  if (/\.json$/i.test(path)) {
    const doc = parse(text), flows = (Array.isArray(doc) ? doc : [doc]).filter(w => Array.isArray(w?.nodes) && w.nodes.some(n => typeof n?.type === 'string'));
    const found = flows.flatMap(w => { const r = n8nFix(w, now); return r ? [{ w, r }] : []; });
    if (found.length) return found.flatMap(({ w, r }) => { const flow = w.name || clientOf(file); return [...r.found.map(x => ({ tool: 'n8n', file, flow, step: x.name, model: x.was ?? null, state: x.refused ? 'off' : x.state === 'off' || x.state === 'soon' ? x.state : 'look', date: x.date ?? null, do: [...(x.fixed ? ['Put a corrected copy in its place: https://just-api.ai/n8n-gpt-4o-shutdown', 'What changes in the copy:'] : []), ...list(x.say)] })), ...rest(w, flow, file, 'n8n', now)]; });
  }
  if (/\.(json|ya?ml|ifpkg)$/i.test(path)) {
    let r = null; try { r = platformFile(text, now); } catch { /* read as an ordinary file below */ }
    if (r) { const doc = parse(text), flow = doc?.name || doc?.title || clientOf(file.split('/').pop());
      const STATE = { 'switched off': 'off', 'will be switched off': 'soon', 'please check': 'look', 'chosen while it runs': 'look', 'not in our list': 'look' };
      return [...r.steps.filter(s => STATE[s.state]).map(s => ({ tool: r.platform, file, flow, step: s.name, model: s.model ?? null, state: STATE[s.state], date: s.last_day ?? null, do: s.do?.length ? list(s.do) : ['We do not know this model. If it is an old one, it is probably off.'] })), ...rest(doc ?? text, flow, file, r.platform, now)]; }
  }
  if (text.length > 1e6) return [];
  const rows = text.split('\n'), keep = m => { const lines = m.lines.filter(l => !REMARK.test(rows[l - 1]) && !/just-api: ok/.test(rows[l - 1])); if (!lines.length) return []; const r = named(m); if (/^(gpt-\d|chatgpt|o\d)/.test(m.id) && !/audio|realtime|transcribe|tts|image/.test(m.id)) r.do.push('The settings of the call change too: https://just-api.ai/gpt-4o-gpt-4-1-shutdown'); return [{ tool: 'Code', file, lines, aside, ...r }]; };
  const open = /gpt-|dall-e|whisper-1|tts-1|\bo[134]\b/.test(text) ? openaiIn(text, now) : [];
  return [...[...claude(text, now), ...open, ...gemini(text, now)].filter(ends).flatMap(keep),
    ...unnamed(text, now).filter(u => !u.maybe && ends(u)).map(u => ({ tool: 'Code', file, lines: u.lines, aside, ...named(u), model: u.model, silent: u.by, do: list([`${u.by} picks this model, because ${u.call} names none.`, ...(u.newer ? [u.newer] : []), u.say, ...(u.page ? [`How: ${u.page}`] : [`Name a model there, for example ${u.use ?? 'gpt-6-luna'}.`])]) }))];
}

const RANK = { off: 0, soon: 1, look: 2 }, late = (a, b) => RANK[a.state] - RANK[b.state] || (a.date || '9').localeCompare(b.date || '9');
/** clients([{ path, items }]) -> one entry for every client, the most urgent first. In code the same model in several files is one row. */
export function clients(files) {
  const by = new Map();
  for (const { path, items } of files) { const name = clientOf(path); if (!by.has(name)) by.set(name, { name, files: 0, rows: [], aside: 0 }); const c = by.get(name); c.files++;
    for (const { aside, ...i } of items) { if (aside) { c.aside++; continue; }
      const places = i.places ?? i.lines?.map(l => `${i.file}:${l}`), same = i.tool === 'Code' && c.rows.find(r => r.tool === 'Code' && r.model === i.model && r.silent === i.silent);
      if (same) same.places.push(...places); else { const { lines, ...row } = i; c.rows.push({ ...row, ...(places && { places: [...places] }) }); } } }
  for (const c of by.values()) { c.rows.sort(late); const due = c.rows.filter(r => r.state === 'soon' && r.date); c.off = c.rows.filter(r => r.state === 'off').length; c.soon = due.length; c.look = c.rows.length - c.off - c.soon; c.first = c.off ? 'off' : due[0]?.date ?? null; c.next = due[0]?.date ?? null; }
  const when = c => (c.first === 'off' ? '0' : c.first ?? (c.look ? '8' : '9'));
  return [...by.values()].sort((a, b) => when(a).localeCompare(when(b)) || b.off + b.soon - a.off - a.soon || a.name.localeCompare(b.name));
}

// ---------- what a person reads ----------
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]), many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const whenOf = r => (r.state === 'off' ? (r.date ? `off since ${day(r.date)}` : 'off already') : r.state === 'soon' ? `stops on ${day(r.date)}` : 'please look');
export const whereOf = r => (r.tool === 'Code' ? 'Code' : `${r.tool}: ${r.flow}${r.step ? `, ${r.step}` : ''}`);
export function headOf(c) { // "1 place with a model that is off already, 3 places with one that ends on 14 January 2027"
  const say = [], days = new Map(), one = () => (say.length ? 'one' : 'a model'); for (const r of c.rows) if (r.state === 'soon') days.set(r.date, (days.get(r.date) ?? 0) + 1);
  if (c.off) say.push(`${many(c.off, 'place')} with a model that is off already`);
  for (const [d, n] of [...days].slice(0, 2)) say.push(`${many(n, 'place')} with ${one()} that ends on ${day(d)}`);
  const more = [...days.values()].slice(2).reduce((a, b) => a + b, 0); if (more) say.push(`${more} later`);
  if (!say.length) return c.look ? `${many(c.look, 'place')} to look at` : 'nothing that ends';
  return say.join(', ');
}
const CSS = `:root{color-scheme:light}body{font:16px/1.55 system-ui,sans-serif;overflow-wrap:anywhere;color:#1c1b19;background:#fff;max-width:980px;margin:0 auto;padding:40px 20px 80px}h1{font-size:30px;line-height:1.2;margin:4px 0 10px}h2{font-size:20px;margin:30px 0 4px}p,ul{margin:6px 0}small{color:#5c5953;font-size:14px}
td,th{overflow-wrap:normal}table{border-collapse:collapse;width:100%;margin:22px 0}th,td{text-align:left;padding:10px 16px 10px 0;border-bottom:1px solid #dedad2;vertical-align:top}th{font-size:14px}.n{white-space:nowrap}.w{width:27%}code{font:13.5px ui-monospace,monospace;overflow-wrap:anywhere}.scroll{overflow-x:auto}.off{color:#a3262a;font-weight:600}.soon{color:#8a5a00;font-weight:600}a{color:#17633f}@media print{body{padding:0;max-width:none}a{color:inherit}}`;
const page = (title, body) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>\n${CSS}\n</style></head><body>\n${body}\n</body></html>\n`;
const link = s => esc(s).replace(/https:\/\/[^\s<]+[^\s<.,]/g, u => `<a href="${u}">${u.replace('https://', '')}</a>`);
const SOURCE = `The days come from the lists of OpenAI, Anthropic (read on ${READ}) and Google (read on ${GREAD}). Azure, Amazon Bedrock, Google Cloud and gateways can have other days. The files were searched for names of models, and nothing was run. A name in a list or a remark is found too, and there nothing needs to change. A name that a program puts together while it runs stays unseen.`;
/** The report for one client. It names no other client. */
export function clientHtml(c, { from = '', now = Date.now() } = {}) {
  const need = c.rows.filter(r => r.state !== 'look'), look = c.rows.filter(r => r.state === 'look'), one = r => `<tr><td class="w"><span class="${r.state}">${esc(whenOf(r)[0].toUpperCase() + whenOf(r).slice(1))}</span><br><code>${esc(r.model ?? 'no model named')}</code></td><td class="w">${esc(whereOf(r))}<br><small>${r.places ? r.places.slice(0, 12).map(p => `<code>${esc(p)}</code>`).join('<br>') + (r.places.length > 12 ? `<br>and ${r.places.length - 12} more` : '') : `<code>${esc(r.file)}</code>`}</small></td><td>${r.do.map(link).join('<br>')}</td></tr>`;
  const table = rows => `<div class="scroll"><table><thead><tr><th>When, and which model</th><th>Where</th><th>What to do</th></tr></thead><tbody>\n${rows.map(one).join('\n')}\n</tbody></table></div>`;
  return page(`${c.name}: AI models that end`, `<small>${from ? `${esc(from)}, ` : ''}${day(new Date(now).toISOString().slice(0, 10))}</small><h1>${esc(c.name)}: ${need.length ? `${many(need.length, 'place')} ${need.length === 1 ? 'needs' : 'need'} another AI model` : 'no AI model that ends'}</h1>
<p>${esc(headOf(c)[0].toUpperCase() + headOf(c).slice(1))}. A model that is off answers with an error, and the step that asks it does not do its work any more.</p>
${need.length ? table(need) : ''}${look.length ? `<h2>Please look at these</h2>${table(look)}` : ''}
<p>A new model gives other answers, also with the same instructions. Compare a few real cases before people use it.</p>
<p><small>${esc(`${many(c.files, 'file')} read.${c.aside ? ` ${many(c.aside, 'name')} in tests, examples and documents left out.` : ''} ${SOURCE}`)} Made with <a href="https://just-api.ai/ai-agency-client-check">just-api clients</a>.</small></p>`);
}
/** The list of all clients, for the agency itself. `file(c)` gives the address of a client's report, or null. */
export function overviewHtml(all, { from = '', now = Date.now(), file = () => null } = {}) {
  const hit = all.filter(c => c.off || c.soon), name = c => (file(c) ? `<a href="${esc(encodeURI(file(c)))}">${esc(c.name)}</a>` : esc(c.name));
  return page('Clients whose AI models end', `<small>${from ? `${esc(from)}, ` : ''}${day(new Date(now).toISOString().slice(0, 10))}</small><h1>${hit.length} of ${many(all.length, 'client')} ${hit.length === 1 ? 'needs' : 'need'} another AI model</h1>
<div class="scroll"><table><thead><tr><th>Client</th><th>First day</th><th>Off already</th><th>Ends later</th><th>To look at</th><th>Where</th></tr></thead><tbody>
${all.map(c => `<tr><td>${name(c)}</td><td class="n">${c.off ? '<span class="off">off already</span>' : c.next ? `<span class="soon">${day(c.next)}</span>` : c.look ? 'please look' : 'nothing ends'}</td><td class="n">${c.off || ''}</td><td class="n">${c.soon || ''}</td><td class="n">${c.look || ''}</td><td>${esc([...new Set(c.rows.map(r => r.tool))].join(', '))}</td></tr>`).join('\n')}
</tbody></table></div><p><small>${esc(SOURCE)} Made with <a href="https://just-api.ai/ai-agency-client-check">just-api clients</a>.</small></p>`);
}
/** One line for every place, for a spreadsheet or a list of tickets. */
export function csv(all) {
  const cell = v => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };
  return '\uFEFF' + [['Client', 'Day', 'State', 'Tool', 'Flow', 'Step', 'File', 'Model', 'What to do'], ...all.flatMap(c => c.rows.map(r => [c.name, r.date, { off: 'off', soon: 'ends', look: 'please look' }[r.state], r.tool, r.flow, r.step, r.places ? r.places.join(' ') : r.file, r.model, r.do.join(' ')]))].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
