// `just-api history`: reads a conversation with Claude (a request, its messages, a log, or a session file), says what the Claude API refuses in it, and writes it put right. Free, nothing leaves the machine.
import { readFileSync, writeFileSync } from 'node:fs';
import { repairHistory } from './history.js';

export function history({ argv, flag, fail, log = console.log }) {
  const file = argv.find((a, i) => !a.startsWith('--') && !['--model', '--write'].includes(argv[i - 1])), model = argv.includes('--model') ? flag('model') : undefined, out = argv.includes('--write') ? flag('write') : null;
  if (!file && process.stdin.isTTY) return fail('Name a JSON file: just-api history conversation.json. It holds the body of a request to Claude or its list of messages. With - it is read from the standard input.');
  let text; try { text = readFileSync(!file || file === '-' ? 0 : file, 'utf8'); } catch { return fail(`Cannot read ${file}.`); }
  let r; try { r = repairHistory(text, { model }); } catch (e) { return fail(e.message); }
  process.exitCode = r.refused.length ? 1 : 0;
  if (argv.includes('--json')) return log(JSON.stringify(r, null, 2));
  const list = (title, rows) => { if (rows.length) log(`\n${title}\n${rows.slice(0, 50).map(x => `  - ${x.at}: ${x.what}`).join('\n')}${rows.length > 50 ? `\n  … and ${rows.length - 50} more` : ''}`); };
  log(`${r.messages_read} messages read${r.converted ? ', and turned from the form of OpenAI into the form of Claude' : ''}. ${r.refused.length ? 'The Claude API refuses this conversation with a 400. It names the first fault only, here are all:' : 'Nothing in them is refused by the rules we check.'}`);
  for (const f of r.refused.slice(0, 50)) log(`  ${f.message}`); if (r.refused.length > 50) log(`  … and ${r.refused.length - 50} more`);
  list('Changed:', r.changes); list('Only you can do this:', r.by_hand);
  if (r.changes.length) {
    const fixed = JSON.stringify(r.fixed, null, 2);
    if (out) { try { writeFileSync(out, fixed + '\n'); log(`\nThe conversation put right: ${out}`); } catch { return fail(`Cannot write ${out}.`); } } else log(`\nThe conversation put right:\n${fixed}`);
  }
  log(`\nThe rules are from Anthropic's documentation and from public reports of the messages. No request was sent.`);
}
