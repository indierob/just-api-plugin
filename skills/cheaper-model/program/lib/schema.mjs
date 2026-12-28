// `just-api schema`: reads a JSON schema (or a request that holds one), says what the Claude API refuses in it, and writes the corrected one. Free, nothing leaves the machine.
import { readFileSync, writeFileSync } from 'node:fs';
import { structured } from './structured.js';

const s = n => (n === 1 ? '' : 's'), own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
export function schema({ argv, flag, fail, log = console.log }) {
  const file = argv.find((a, i) => !a.startsWith('--') && !['--model', '--write'].includes(argv[i - 1]));
  const model = argv.includes('--model') ? flag('model') : 'claude-opus-5-6', out = argv.includes('--write') ? flag('write') : null, all = argv.includes('--required');
  if (!file && process.stdin.isTTY) return fail('Name a JSON file: just-api schema schema.json. A Pydantic model prints its own with Order.model_json_schema(). With - the schema is read from the standard input.');
  let text; try { text = readFileSync(!file || file === '-' ? 0 : file, 'utf8'); } catch { return fail(`Cannot read ${file}.`); }
  let input; try { input = JSON.parse(text); } catch (e) { return fail(`${!file || file === '-' ? 'The input' : file} is not valid JSON: ${e.message}`); }
  let r; try { r = structured(input, { model, decide: all }); } catch (e) { return fail(e.message); }
  const refused = r.parts.reduce((n, p) => n + p.refused.length, 0) + r.limits.length, left = r.parts.reduce((n, p) => n + p.left.length, 0) + r.limits_after.length;
  if (argv.includes('--json')) { log(JSON.stringify({ model, refused_count: refused, ...r }, null, 2)); process.exitCode = refused ? 1 : 0; return; }
  const list = (title, rows) => { if (rows.length) log(`\n${title}\n${rows.map(x => `  - ${x}`).join('\n')}`); }, at = (p, x) => `${r.parts.length > 1 ? `${p.name} ` : ''}${x.at}`;
  log(refused ? `${model} refuses this with a 400:` : `${model} takes this schema.`);
  for (const p of r.parts) for (const x of p.refused) log(`  ${p.name}: ${x.message}\n      at ${x.at}`);
  for (const m of r.limits) log(`  ${m}`);
  list('Changed:', r.parts.flatMap(p => p.changes.map(x => `${at(p, x)}: ${x.what}`)));
  list('Claude reads these rules and nothing enforces them, so check them in your code:', r.parts.flatMap(p => p.check.map(x => `${at(p, x)}: ${x.rule}`)));
  list('Say this in your prompt too, because the description alone is not always followed:', r.parts.flatMap(p => p.prompt));
  list('The answer has another shape here. Turn it back in your code, see https://just-api.ai/claude-structured-output-errors#back', r.parts.flatMap(p => p.unpack.map(x => `${at(p, x)}: ${x.how === 'pairs' ? 'a list of { key, value } in place of an object with free keys' : 'a text with JSON in place of any value'}`)));
  list('Only you can change this:', r.parts.flatMap(p => p.by_hand.map(x => `${at(p, x)}: ${x.what}`)));
  list('Still over a limit of this model:', r.limits_after.map(x => `${x}. Make fields required, or split the request.`));
  list('Good to know:', r.parts.flatMap(p => p.notes.filter(x => !r.decided || !x.text.startsWith('Not required')).map(x => `${at(p, x)}: ${x.text}`)));
  if (r.decided && !all) log(`\n${r.decided.fields.length} field${s(r.decided.fields.length)} may be left out. ${model} writes the fields in the order of the schema and cannot go back, so a value can be lost although the input has it.\nFor a schema with every field required, and null for "not given", add --required. More: https://just-api.ai/claude-structured-output-missing-fields`);
  if (all && !r.decided) log('\nEvery field is required already.');
  if (all && r.decided) { list('Required now. In your code, read the value in this list as "not given":', r.decided.fields.map(x => `${r.parts.length > 1 ? `${x.part} ` : ''}${x.at}: ${x.means}${own(x, 'default') ? `, or the default ${JSON.stringify(x.default)}` : ''}`)); list('Still over a limit of this model:', r.decided.over); }
  if (r.parts.some(p => p.changes.length) || (all && r.decided)) {
    const fixed = JSON.stringify(all && r.decided ? r.decided.schema : r.fixed, null, 2);
    if (out) { try { writeFileSync(out, fixed + '\n'); log(`\nCorrected version: ${out}`); } catch { return fail(`Cannot write ${out}.`); } } else log(`\nCorrected version${left ? ' (not complete, see above)' : ''}:\n${fixed}`);
  }
  log(`\nThe rules are from Anthropic's documentation. No request was sent.`);
  process.exitCode = refused ? 1 : 0;
}
