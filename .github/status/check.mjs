// node check.mjs old.json new.json: checks the four parts of just-api.ai once and adds the result to the day.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const UA = { 'user-agent': 'just-api-verifica' }, S = 'https://just-api.ai';
const json = (path, init) => fetch(S + path, init).then(async r => ({ r, j: await r.json().catch(() => null) }));
export const PARTS = {
  mcp: async o => { const { r, j } = await json('/mcp', { ...o, method: 'POST', headers: { ...UA, 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"check_claude_models","arguments":{"text":"claude-sonnet-4-5"}}}' }); return { r, ok: j?.result?.structuredContent?.models?.length === 1 }; },
  site: async o => { const r = await fetch(S + '/', { ...o, headers: UA }); return { r, ok: (await r.text()).includes('</html>') }; },
  program: async o => { const r = await fetch(S + '/just-api.tgz', { ...o, headers: UA }); return { r, ok: (await r.arrayBuffer()).byteLength > 1e5 }; },
  key: async o => { const { r, j } = await json('/api/license?key=status', { ...o, headers: UA }); return { r, ok: j?.valid === false }; },
};
// ok, bad, or null when the protection against robots of our host stopped the check, which says nothing about the part.
export async function once(part) {
  const t = Date.now();
  try { const { r, ok } = await PARTS[part]({ signal: AbortSignal.timeout(15000) }); return r.headers.get('x-vercel-mitigated') ? { ok: null } : { ok: r.status === 200 && ok, ms: Date.now() - t }; } catch { return { ok: false, ms: Date.now() - t }; }
}
export function add(old, found, now = new Date()) {
  const h = { from: old.from ?? now.toISOString(), last: now.toISOString(), days: { ...old.days }, failed: [...(old.failed ?? [])] }, day = now.toISOString().slice(0, 10), d = h.days[day] = structuredClone(h.days[day] ?? {});
  for (const [p, { ok, ms }] of Object.entries(found)) { if (ok === null) continue; const x = d[p] ??= { n: 0, ok: 0, ms: 0 }; x.n++; if (ok) { x.ok++; x.ms += ms; } else h.failed.push([now.toISOString().slice(0, 16) + 'Z', p]); }
  const keep = Object.keys(h.days).sort().slice(-90); h.days = Object.fromEntries(keep.map(k => [k, h.days[k]])); h.failed = h.failed.filter(f => f[0].slice(0, 10) >= keep[0]).slice(-500); return h;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const found = {}; for (const p of Object.keys(PARTS)) { found[p] = await once(p); if (found[p].ok !== true) { await new Promise(r => setTimeout(r, 20000)); found[p] = await once(p); } }
  let old = {}; try { old = JSON.parse(readFileSync(process.argv[2], 'utf8')); } catch {}
  writeFileSync(process.argv[3], JSON.stringify(add(old, found)) + '\n'); console.log(JSON.stringify(found));
}
