// `just-api collect`: fetches the workflows of n8n servers and the scenarios of a Make account into one folder for each client, for `just-api clients`.
// It only reads (GET), it sends each key only to the server that the key is for, and it follows no redirect.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const LIST = '.just-api-collected.json', LIMIT = 100, KEYS = { n8n: 'N8N_API_KEY', make: 'MAKE_API_TOKEN' };
const local = h => /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]$)|\.(local|internal|lan)$/.test(h) || !h.includes('.');
// A name that every file system takes, and that a person still recognises.
const safe = (s, or = 'unnamed') => String(s ?? '').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().replace(/^[.\s-]+|[.\s-]+$/g, '').slice(0, 80).trim() || or;
const isMake = host => /(^|\.)make(\.celonis)?\.com$/.test(host);
export const parseEnv = text => Object.fromEntries(text.split(/\r?\n/).map(l => l.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/)).filter(Boolean).map(m => [m[1], m[2].replace(/^(["'])(.*)\1$/, '$2')]));

// What one line of the settings file, or the address on the command line, means.
export function sourceOf(name, x, env = {}) {
  const raw = typeof x === 'string' ? x : x?.address; let url; try { url = new URL(/^https?:\/\//i.test(raw) ? raw : `${local(String(raw).split(/[:/]/)[0]) ? 'http' : 'https'}://${raw}`); if (!raw) throw 0; } catch { throw new Error(`${name}: “${raw ?? ''}” is no address.`); }
  if (url.protocol === 'http:' && !local(url.hostname)) throw new Error(`${name}: use https for ${url.host}, otherwise the key travels readable through the net.`);
  const kind = isMake(url.hostname) ? 'make' : 'n8n', by = x?.by ?? null, allowed = kind === 'make' ? ['team', 'folder', 'organization'] : ['tag', 'folder'];
  if (by && !allowed.includes(by)) throw new Error(`${name}: “by” can be ${allowed.join(', ').replace(/, ([^,]*)$/, ' or $1')} for ${kind === 'make' ? 'Make' : 'n8n'}.`);
  const key = x?.key ?? KEYS[kind]; if (!/^[A-Za-z_]\w*$/.test(key)) throw new Error(`${name}: “key” is the name of a variable that holds the key, for example "${KEYS[kind]}", and not the key itself.`);
  if (!env[key]) throw new Error(`${name}: the variable ${key} is not set, and there is no ${key}=… in a file .env. ${kind === 'make' ? 'The token is made in Make: your picture, Profile, API, Add token, with the scopes organizations:read, teams:read and scenarios:read' : 'The key is made in n8n: Settings, n8n API, Create an API key, with the scopes workflow:list and workflow:read'}.`);
  // People paste the address of a page, with /home/workflows or /api/v1 behind it. n8n can live below a path, so only these known ends are cut.
  const path = kind === 'make' ? '' : url.pathname.replace(/\/(api\/v1|home|workflows?|signin|settings|projects)(\/.*)?$/, '').replace(/\/+$/, '');
  return { name, kind, by, base: url.origin + path + (kind === 'make' ? '/api/v2' : '/api/v1'), host: url.host, key: env[key] };
}

const wait = ms => new Promise(r => setTimeout(r, ms));
function getter(s, { pause = wait, fetch: f = fetch } = {}) {
  const headers = { accept: 'application/json', 'user-agent': 'just-api-collect', ...(s.kind === 'make' ? { authorization: `Token ${s.key}` } : { 'x-n8n-api-key': s.key }) };
  return async (path, what) => {
    for (let n = 0; ; n++) {
      let r; try { r = await f(s.base + path, { headers, redirect: 'manual', signal: AbortSignal.timeout(60000) }); } catch (e) { if (n < 2) { await pause(1500 * (n + 1)); continue; } throw new Error(`${s.host} does not answer (${e.cause?.code ?? e.name}).`); }
      if (r.status === 429 && n < 8) { const t = Number(r.headers.get('retry-after')); await pause(Math.min(t > 0 ? t : 15, 90) * 1000); continue; }
      if (r.status >= 500 && n < 2) { await pause(2000 * (n + 1)); continue; }
      if (r.status >= 300 && r.status < 400) throw new Error(`${s.host} sends us to ${(() => { try { return new URL(r.headers.get('location'), s.base).origin; } catch { return 'another address'; } })()}. Give the address that is valid in the end; a key is not passed on.`);
      const text = await r.text(); let j; try { j = JSON.parse(text); } catch { j = null; }
      if (r.ok && j) return j;
      const said = String(j?.message ?? j?.detail ?? '').slice(0, 160), more = said ? ` It said: ${said}` : '';
      if (r.status === 401) throw new Error(`${s.host} does not accept the key${s.kind === 'make' ? ', or the key lacks a scope' : ''}.${more}`);
      if (r.status === 403) throw new Error(`The key for ${s.host} may not read ${what}.${more}`);
      if (r.status === 404 || (r.ok && !j)) throw Object.assign(new Error(s.kind === 'make' ? `Make has no ${what} here.${more}` : `There is no n8n API at ${s.base}. It can be switched off (N8N_PUBLIC_API_DISABLED), and the trial of n8n Cloud has none.`), { status: 404 });
      if (/includeParentFolder/.test(said)) throw new Error(`The n8n at ${s.host} is too old to name the folders. Use --by tag, or --client with a name.`);
      throw new Error(`${s.host} answered ${r.status} when asked for ${what}.${more}`);
    }
  };
}

// n8n: what runs is the published version. In the versions that have one, the list gives it next to the draft.
async function n8n(s, { get, active }) {
  const out = []; let cursor = '', left = 0;
  do {
    const j = await get(`/workflows?limit=${LIMIT}&excludePinnedData=true${s.by === 'folder' ? '&includeParentFolder=true' : ''}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, 'the workflows');
    for (const w of j.data ?? []) { if (w.isArchived) continue; const on = w.activeVersionId !== undefined ? w.activeVersionId !== null : !!w.active; if (active && !on) { left++; continue; } out.push({ w, on }); }
    cursor = j.nextCursor;
  } while (cursor);
  const folders = new Map();
  if (s.by === 'folder') for (const p of new Set(out.filter(x => x.w.parentFolder).map(x => x.w.shared?.find(y => y.role === 'workflow:owner')?.projectId ?? x.w.shared?.[0]?.projectId).filter(Boolean))) {
    for (let skip = 0, n = 1; n; skip += n) { const j = await get(`/projects/${encodeURIComponent(p)}/folders?take=${LIMIT}&skip=${skip}`, 'the folders (scope folder:list)'); const a = (j.data ?? []).filter(x => !folders.has(x.id)); n = a.length; for (const x of a) folders.set(x.id, x); }
  }
  const top = id => { let x = folders.get(id), n = 0; while (x?.parentFolderId && folders.has(x.parentFolderId) && n++ < 50) x = folders.get(x.parentFolderId); return x?.name; };
  return { left, files: out.flatMap(({ w, on }) => {
    const v = on && Array.isArray(w.activeVersion?.nodes) ? w.activeVersion : w, body = { name: w.name, active: on, nodes: v.nodes ?? [], connections: v.connections ?? {}, settings: w.settings ?? {} };
    const who = s.by === 'tag' ? (w.tags?.length ? w.tags.map(t => t.name) : ['(no tag)']) : s.by === 'folder' ? [(w.parentFolder && top(w.parentFolder.id)) ?? '(no folder)'] : [s.name];
    return who.map(client => ({ client, on, file: `${safe(w.name, 'workflow')} (${safe(w.id)}).json`, body }));
  }) };
}

// Make: one token reads every organisation of its zone that the person belongs to. A team is a client; where an organisation has only one team, the organisation is.
async function make(s, { get, active, note }) {
  const all = async (path, field, what) => { const a = new Map(); for (let skip = 0; ;) { const j = await get(`${path}${path.includes('?') ? '&' : '?'}pg%5Blimit%5D=${LIMIT}&pg%5Boffset%5D=${skip}`, what), l = j[field] ?? [], n = a.size; for (const x of l) a.set(x.id, x); skip += l.length; if (a.size === n || l.length < Math.min(LIMIT, j.pg?.limit || LIMIT)) return [...a.values()]; } };
  const cols = (...c) => c.map(x => `cols%5B%5D=${x}`).join('&'), files = []; let left = 0;
  for (const o of await all(`/organizations?${cols('id', 'name', 'zone')}`, 'organizations', 'organisations')) {
    if (o.zone && o.zone !== s.host) { note(`${o.name} is in the zone ${o.zone}. It needs its own token from there: collect https://${o.zone}`); continue; }
    const teams = new Map((await all(`/teams?organizationId=${o.id}`, 'teams', 'teams')).map(t => [t.id, t.name]));
    for (const c of await all(`/scenarios?organizationId=${o.id}&${cols('id', 'name', 'teamId', 'folderPath', 'isActive', 'concept')}`, 'scenarios', 'scenarios')) {
      const on = !!c.isActive; if (active && !on) { left++; continue; }
      let j; try { j = await get(`/scenarios/${c.id}/blueprint`, 'this blueprint'); } catch (e) { if (e.status !== 404) throw e; note(`${c.name} (${o.name}) has no blueprint.`); continue; }
      const body = j.response?.blueprint ?? j.blueprint; if (!Array.isArray(body?.flow)) { note(`${c.name} (${o.name}): Make's answer holds no blueprint.`); continue; }
      const team = teams.get(c.teamId) ?? `team ${c.teamId}`, client = s.by === 'organization' ? o.name : s.by === 'folder' ? String(c.folderPath ?? '').split('/').filter(Boolean)[0] ?? '(no folder)' : teams.size > 1 ? team : o.name;
      files.push({ client, on, file: `${safe(c.name, 'scenario')} (${c.id}).blueprint.json`, body: { name: c.name, ...body } });
    }
  }
  return { left, files };
}

export async function collect({ what, out = 'clients', by, client, active = false, fail, log = console.log, env = process.env, pause, fetch: f }) {
  const usage = 'Give the address of an n8n server or of your Make zone, or a file with several: just-api collect https://n8n.example.com, just-api collect https://eu1.make.com, just-api collect sources.json';
  if (!what) return fail(usage);
  const root = resolve(out), keys = f => ({ ...(existsSync(f) ? parseEnv(readFileSync(f, 'utf8')) : {}), ...env }); let list;
  try {
    if (/\.json$/i.test(what) && !/^https?:/i.test(what)) {
      if (!existsSync(what)) return fail(`There is no file ${what}.`);
      const all = keys(join(dirname(resolve(what)), '.env')); let j; try { j = JSON.parse(readFileSync(what, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { return fail(`${what} is no valid JSON: ${e.message}`); }
      if (!j || typeof j !== 'object' || Array.isArray(j) || !Object.keys(j).length) return fail(`${what} should look like this: {"dentist": {"address": "https://n8n.dentist.example", "key": "DENTIST_KEY"}}`);
      list = Object.entries(j).map(([name, x]) => { try { return sourceOf(name, x, all); } catch (e) { return { name, why: e.message }; } });
    } else { const s = sourceOf(client ?? '', { address: what, by }, keys(resolve('.env'))); list = [{ ...s, name: client ?? s.host.replace(/:\d+$/, '') }]; }
  } catch (e) { return fail(e.message.replace(/^: /, '')); }

  const fresh = !existsSync(root); let before = {}; try { before = JSON.parse(readFileSync(join(root, LIST), 'utf8')) ?? {}; } catch { /* the first time */ }
  const used = new Set(), seen = new Map(); let bad = 0, total = 0, off = 0, left = 0, gone = 0;
  for (const s of list) {
    const note = t => log(`  ${s.name}: ${t}`); if (s.why) { bad++; log(`  ${s.why}`); continue; }
    let r; try { r = await (s.kind === 'make' ? make : n8n)(s, { get: getter(s, { pause, fetch: f }), active, note }); } catch (e) { bad++; note(`${e.message.replace(/([^.!?])$/, '$1.')} Nothing was changed for this one.`); continue; }
    const id = `${s.name} ${s.base}`, mine = [];
    for (const x of r.files) {
      const dir = safe(x.client), path = `${dir}/${x.file}`; mkdirSync(join(root, dir), { recursive: true }); writeFileSync(join(root, path), JSON.stringify(x.body, null, 2) + '\n');
      if (!mine.some(p => p.endsWith('/' + x.file))) { total++; if (!x.on) off++; } // with two tags it lies in two folders
      mine.push(path); used.add(path); seen.set(dir, (seen.get(dir) ?? 0) + 1);
    }
    // What we wrote for this source earlier and what is no longer there, for example a workflow that was renamed or deleted.
    for (const p of before[id] ?? []) if (!used.has(p) && !p.split('/').includes('..') && / \([^()]+\)(\.blueprint)?\.json$/.test(p) && existsSync(join(root, p))) { rmSync(join(root, p)); gone++; }
    before[id] = mine; left += r.left;
  }
  if (!total) { if (!bad) log(left ? `All ${left} workflows there are switched off. Without --active they are collected too.` : 'There are no workflows to collect.'); process.exitCode = bad ? 1 : 0; return; }
  writeFileSync(join(root, LIST), JSON.stringify(before, null, 1) + '\n'); if (fresh) writeFileSync(join(root, '.gitignore'), '*\n');
  const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`, wide = Math.min(40, Math.max(...[...seen.keys()].map(k => k.length)) + 2);
  log(''); for (const [c, k] of [...seen].sort((a, b) => a[0].localeCompare(b[0]))) log(`  ${c.padEnd(wide)}${k}`);
  log(`\nCollected ${n(total, 'workflow')} of ${n(seen.size, 'client')} into ${out}.${off ? ` ${off} of them ${off === 1 ? 'is' : 'are'} switched off; --active leaves those out.` : ''}${left ? ` Left out because they are switched off: ${left}.` : ''}${gone ? ` ${n(gone, 'file')} from last time removed, because ${gone === 1 ? 'its workflow has' : 'their workflows have'} gone or changed the name.` : ''}
A step can hold what somebody typed into it, also a key. Keep this folder to yourself.

Next: just-api clients ${/\s/.test(out) ? `"${out}"` : out} --from "Your agency"`);
  if (bad) process.exitCode = 1;
}
