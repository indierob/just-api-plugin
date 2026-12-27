// `just-api explain`: an error of the Claude API or a whole request in, causes and repairs out. Free, nothing leaves the machine.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { explain as errorsIn } from './errors.js';
import { repairRequest, requestIn } from './repair.js';

const plain = t => t.replace(/\[([^\]]+)\]\((https:[^)]+)\)/g, '$1 ($2)').replace(/`/g, '');
export function explain({ argv, flag, fail, log = console.log }) {
  const words = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--write'), out = argv.includes('--write') ? flag('write') : null, json = argv.includes('--json');
  if (!words.length && process.stdin.isTTY) return fail('Name a file with the error or the request, or put the message in quotes: just-api explain "messages.3: `tool_use` ids were found without …". With - it is read from the standard input.');
  let text; try { text = !words.length || words[0] === '-' ? readFileSync(0, 'utf8') : words.length === 1 && existsSync(words[0]) ? readFileSync(words[0], 'utf8') : words.join(' '); } catch { return fail(`Cannot read ${words[0]}.`); }
  let body = null; try { body = requestIn(JSON.parse(text)); } catch { /* not JSON, so a message or a log */ }
  const show = e => { log(`\n${plain(e.message)}`); if (e.at?.length) log(`  Where: ${e.at.join(', ')}`); if (e.why) log(`  Why:   ${plain(e.why)}\n  Do:    ${plain(e.fix)}`); if (e.page) log(`  More:  ${e.page}`); };
  if (!body) {
    const found = errorsIn(text); if (json) return log(JSON.stringify(found, null, 2));
    if (!found.length) { process.exitCode = 1; return log('No error of the Claude API that we know is in this text. Try the request itself: just-api explain request.json'); }
    return found.forEach(show);
  }
  const r = repairRequest(body); process.exitCode = r.refused.length ? 1 : 0; if (json) return log(JSON.stringify(r, null, 2));
  if (!r.refused.length) log('We find nothing in this request that the Claude API refuses. If it does, run explain on its message.');
  else { log(`The Claude API refuses this request. It names the first fault only, here ${r.refused.length === 1 ? 'it is' : `are all ${r.refused.length}`}:`); r.refused.slice(0, 30).forEach(show); if (r.refused.length > 30) log(`\n… and ${r.refused.length - 30} more`); }
  const list = (title, rows) => { if (rows.length) log(`\n${title}\n${rows.slice(0, 50).map(x => `  - ${plain(`${x.at}: ${x.what}`)}`).join('\n')}${rows.length > 50 ? `\n  … and ${rows.length - 50} more` : ''}`); };
  if (r.refused.length) list('Changed:', r.changes); list('Only you can do this:', r.by_hand);
  if (r.refused.length && r.changes.length) { const fixed = JSON.stringify(r.fixed, null, 2); if (out) { try { writeFileSync(out, fixed + '\n'); log(`\nThe corrected request: ${out}`); } catch { return fail(`Cannot write ${out}.`); } } else log(`\nThe corrected request:\n${fixed}`); }
  log("\nThe rules are from Anthropic's documentation and from public reports of the messages. No request was sent.");
}
