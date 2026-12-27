// `just-api compare`: the requests of a log, each against the one before it. Why the prompt cache misses, and which thinking blocks fail.
// Reads files on this machine. Calls no model and sends nothing.
import { readFileSync } from 'node:fs';
import { comparePasted, needsWork } from './prefix.js';

const text = t => t.replace(/\[([^\]]+)\]\((https:[^)]+)\)/g, '$1 ($2)').replace(/`/g, ''), s = n => (n === 1 ? '' : 's');
const read = f => { try { return readFileSync(f, 'utf8'); } catch { throw new Error(`Cannot read ${f}.`); } };
export function compareLog({ files, json, fail, log = console.log }) {
  if (!files.length) return fail('Name the file with your requests: just-api compare requests.jsonl\nOr two files, the first request and the next one: just-api compare first.json second.json');
  let all; try { all = comparePasted(...files.map(read)); } catch (e) { return fail(text(e.message)); }
  const bad = all.filter(needsWork); if (bad.length) process.exitCode = 1;
  if (json) return log(JSON.stringify(all, null, 2));
  for (const r of bad.slice(0, 50)) {
    log(`\nRequest ${r.second}, after request ${r.first}\n  Cache:    ${text(r.cache_text)}\n  Thinking: ${text(r.thinking_text)}`);
    for (const c of [...r.settings.map(x => ({ path: x.path, what: x.what, fix: x.fix })), ...r.changes]) {
      log(`  - ${text(c.what)} (${c.path})`);
      if (c.before) log(`      before: ${c.before.replace(/\s+/g, ' ')}`);
      if (c.after) log(`      now:    ${c.after.replace(/\s+/g, ' ')}`);
      log(`      ${text(c.fix)}`);
    }
    for (const n of r.notes) log(`  * ${text(n)}`);
  }
  if (bad.length > 50) log(`\n… and ${bad.length - 50} more. --json shows all.`);
  const lost = bad.reduce((n, r) => n + (r.cache.extra_usd || 0), 0), failing = bad.filter(r => ['error', 'possible'].includes(r.thinking.result)).length;
  log(`\nCompared ${all.length} pair${s(all.length)} of requests: ${bad.length} with something to look at.${lost >= .01 ? ` The cache misses cost about $${lost.toFixed(2)}.` : ''}${failing ? ` ${failing} can end in a 400 because of a thinking block.` : ''}
Token numbers are estimates. The time between requests and the beta headers are not in the file. More: https://just-api.ai/claude-cache-miss`);
}
