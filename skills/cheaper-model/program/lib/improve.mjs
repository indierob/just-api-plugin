// just-api improve: finds the sentence that a small model was missing, and tests it, also on cases that its writer has not seen.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { operations } from './api.mjs';
import { resolve } from './check.js';
import { improvedHtml } from './report.mjs';

const text = f => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8').trim();

const json = s => JSON.parse(String(s).slice(String(s).indexOf('{'), String(s).lastIndexOf('}') + 1));

// Names, ids and numbers of the test. In an instruction they would only help with the test itself.
function details(test, expand) {
  const all = new Set(), walk = v => { if (v && typeof v === 'object') Object.values(v).forEach(walk); else if (typeof v === 'number' ? Math.abs(v) >= 1000 : typeof v === 'string' && v.length > 3 && v.length < 80 && v !== '(text)' && (/\d/.test(v) || /^\p{Lu}/u.test(v))) all.add(String(v)); };
  walk(test.data); for (const t of test.tasks) { walk(expand(t.data)); walk(t.expected?.writes?.map(w => w.with)); }
  for (const t of test.tasks) for (const m of t.request.matchAll(/[\p{L}\d#_-]*\d{3,}[\p{L}\d_-]*/gu)) all.add(m[0]);
  const now = (test.instructions + JSON.stringify(test.source)).toLowerCase();
  return [...all].filter(x => !now.includes(x.toLowerCase()));
}

// The test with other text. Throws when a change does not fit.
function withText(test, changes, { describe, expand }) {
  const out = { ...test, source: structuredClone(test.source), describe: { ...test.describe } }, words = details(test, expand);
  for (const c of changes) {
    const fresh = c.add || c.new || c.description || '';
    if (!fresh) throw new Error(`A change of "${c.where}" has no text.`);
    const used = words.filter(w => new RegExp(`(?<![\\p{L}\\d])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'iu').test(fresh));
    if (used.length) throw new Error(`This text uses details of the examples (${used.slice(0, 4).join(', ')}): "${fresh}". Write the rule so that it holds for any request.`);
    if (c.where !== 'instructions') { if (!describe(out.source, c.where, fresh)) throw new Error(`There is no call "${c.where}".`); out.describe[c.where] = fresh; }
    else if (c.add) out.instructions = `${out.instructions.trimEnd()}\n${/^\s*- /m.test(out.instructions.trimEnd().split('\n').at(-1)) && !/^- /.test(c.add) ? '- ' : ''}${c.add}`;
    else { if (out.instructions.split(c.old).length !== 2) throw new Error(`"old" must be a passage that is in the instructions exactly once: "${c.old}"`); out.instructions = out.instructions.replace(c.old, () => c.new); }
  }
  return out;
}

async function ask(system, prompt, writer, { claude, choose }, use) {
  let spent = 0, more = '';
  for (let attempt = 1; ; attempt++) {
    const res = await claude(['-p', ...choose(writer), '--tools', '', '--system-prompt', system], { input: prompt + more, timeout: 420000 });
    spent += res.total_cost_usd || 0;
    if (res.is_error) return { spent, error: String(res.result) };
    try { return { spent, value: use(json(res.result)) }; } catch (e) {
      if (attempt === 3) return { spent, error: e.message };
      more = `\n\nYour last answer had this problem:\n${e.message}\nReturn the whole corrected JSON object.\n\nYour last answer was:\n${String(res.result).slice(0, 30000)}`;
    }
  }
}

export async function improve(file, cli) {
  const { VERSION, describe, expand, extras, fail, flag, judge, loadTest, named, proof, why, work } = cli;
  const test = await loadTest(file), at = f => join(test.base, named(test.path, f)), runs = Math.max(1, Number(flag('runs', 5))), parallel = Math.max(1, Number(flag('parallel', 6))), cap = Number(flag('max-cost', 5)), rounds = Math.max(1, Number(flag('rounds', 3))), writer = flag('writer', 'sonnet');
  if (![runs, parallel, cap, rounds].every(Number.isFinite)) fail('--runs, --parallel, --rounds and --max-cost must be numbers.');
  if (!existsSync(at('report-runs.json'))) fail('Run the test first: just-api run');
  const old = JSON.parse(readFileSync(at('report.json'), 'utf8')), before = JSON.parse(readFileSync(at('report-runs.json'), 'utf8')), model = flag('to', flag('small', old.models.small)), ops = operations(test.source, test.rules);
  const verdicts = judge(test, before, { large: old.models.large, small: model }).filter(v => v.expected && v.small.runs), known = new Map(verdicts.map(v => [v.task, v.expected])), tasks = test.tasks.filter(t => known.has(t.name));
  const isRight = (t, r) => !r.error && !!extras(t, known.get(t.name), r, ops), count = (t, results) => { const v = results.filter(r => r.task === t.name && r.model === model && !r.error); return { right: v.filter(r => isRight(t, r)).length, runs: v.length }; };
  if (!tasks.length) fail(`The last run has no results of ${model} with a known right outcome.`);
  const first = new Map(tasks.map(t => [t.name, count(t, before)])), weak = tasks.filter(t => first.get(t.name).right < first.get(t.name).runs), sound = tasks.filter(t => !weak.includes(t));
  if (!weak.length) { console.log(`${model} was right in every run. There is nothing to improve.`); return; }
  let spent = 0, stopped = false;
  const notes = [], go = async (t, list, n = runs) => { const w = await work(Array.from({ length: n }, () => list.map(task => ({ test: t, task, model }))).flat(), { parallel, cap, spent }); spent = w.spent; stopped ||= w.stopped; return w.results; };
  const calls = ops.map(o => `${o.id}\n  ${describe(test.source, o.id)?.text || '(no description)'}\n  ${test.api ? 'parameters and body' : 'input'}: ${JSON.stringify(test.api ? { parameters: o.params?.map(p => p.name), body: o.body && resolve(test.source, o.body)?.properties && Object.keys(resolve(test.source, o.body).properties) } : o.tool.inputSchema?.properties || {}).slice(0, 1500)}`).join('\n').slice(0, 200000);
  console.log(`${model} was wrong at times in ${weak.length} of ${tasks.length} tasks. ${writer} first writes a new case of each, to test on later.`);

  // New cases of the same kind, written before anyone looks for the missing sentence.
  const twins = (await Promise.all(weak.map(async t => {
    const data = JSON.stringify({ ...test.data, ...expand(t.data) }, null, 0).slice(0, 60000), exp = known.get(t.name);
    const r = await ask('You write test cases. You answer with one JSON object and nothing else.', `${text('twin.txt')}\n\nThe agent's instructions:\n${test.instructions}\n\nIts calls:\n${calls}\n\nThe records:\n${data}\n\nThe first task:\n${JSON.stringify({ name: t.name, request: t.request, faults: t.faults, expected: exp }, null, 1)}`, writer, cli, x => {
      const task = { ...t, name: `${t.name} (new case)`, request: String(x.request || ''), expected: x.expected, ...(x.add && { data: { ...expand(t.data), ...Object.fromEntries(Object.entries(x.add).map(([k, v]) => { const own = { ...test.data, ...expand(t.data) }[k]; if (!Array.isArray(own)) throw new Error(`"add" names "${k}", which is not one of the collections: ${Object.keys({ ...test.data, ...t.data }).join(', ')}.`); return [k, [...own, ...v]]; })) } }) };
      if (!task.request || !task.expected || ('answer' in exp) !== ('answer' in task.expected)) throw new Error('The new task needs a request, and an outcome of the same form as the first one.');
      if (JSON.stringify(task.expected) === JSON.stringify(exp) && (exp.writes?.length || 'answer' in exp)) throw new Error('The outcome is the same as in the first task. Use other records.');
      const problems = proof({ data: test.data, rules: { ...test.rules, ...t.rules }, tasks: [task] }, test.source).filter(p => p.startsWith('Task '));
      if (problems.length) throw new Error(problems.join('\n'));
      return task;
    });
    spent += r.spent;
    if (r.error) notes.push(`No new case for "${t.name}": ${r.error.slice(0, 200)}`);
    return r.value;
  }))).filter(Boolean);
  for (const t of twins) known.set(t.name, t.expected);

  const show = (t, r) => `${isRight(t, r) ? 'A run that was right' : 'A run that was wrong'}\n${isRight(t, r) ? '' : why(t, known.get(t.name), r).map(w => '  ' + w).join('\n') + '\n'}  Its calls:\n${r.calls.slice(0, 25).map(c => `  ${c.call} ${JSON.stringify(c.input).slice(0, 400)} -> ${c.status} ${c.out || ''}${c.cut ? ' (more rows were left)' : ''}`).join('\n')}\n  It said at the end: ${r.text.slice(0, 700)}`;
  const cases = results => tasks.filter(t => { const c = count(t, results); return c.right < c.runs; }).map(t => { const v = results.filter(r => r.task === t.name && r.model === model && !r.error), c = count(t, results), good = v.find(r => isRight(t, r)) || before.find(r => r.task === t.name && isRight(t, r)); return `## ${t.name}: right in ${c.right} of ${c.runs} runs\nRequest: ${t.request}\nThe right outcome: ${JSON.stringify(known.get(t.name))}\n${[...v.filter(r => !isRight(t, r)).slice(0, 2), ...(good ? [good] : [])].map(r => show(t, r)).join('\n')}`; }).join('\n\n');
  const base = `${text('improve.txt')}\n\nThe agent's instructions now:\n${test.instructions || '(none)'}\n\nIts calls now:\n${calls}\n\nTasks that are right today: ${sound.map(t => `${t.name}: ${t.request.replace(/\s+/g, ' ').slice(0, 200)}`).join('\n') || 'none'}\n\n`;
  let best = null, last = null, seen = before;
  const sum = c => weak.reduce((s, t) => s + c.get(t.name).right / Math.max(1, c.get(t.name).runs), 0);
  for (let round = 1; round <= rounds && spent < cap; round++) {
    console.log(`\nRound ${round}: ${writer} looks for the missing sentence.`);
    const r = await ask('You improve instructions for AI agents. You answer with one JSON object and nothing else.', `${base}Tasks that go wrong:\n\n${cases(before)}${last ? `\n\nYou already tried these changes:\n${JSON.stringify(last.changes)}\nWith them, these runs still went wrong:\n\n${cases(last.results) || '(none)'}\n\nReturn a better complete set of changes to the original text.` : ''}`, writer, cli, x => { const changes = x.changes || []; return { changes, not_text: x.not_text || {}, test: withText(test, changes, cli) }; });
    spent += r.spent;
    if (r.error) { notes.push(`Round ${round} gave no usable change: ${r.error.slice(0, 300)}`); continue; }
    if (!r.value.changes.length) { notes.push(...Object.entries(r.value.not_text).map(([t, w]) => `${t}: ${w}`)); break; }
    for (const c of r.value.changes) console.log(`  ${c.where}: ${c.add || c.new || c.description}`);
    const results = await go(r.value.test, tasks), now = new Map(tasks.map(t => [t.name, count(t, results)]));
    if (stopped) { notes.push(`Stopped at $${spent.toFixed(2)}. Raise --max-cost to finish.`); break; }
    const worse = sound.filter(t => now.get(t.name).right < now.get(t.name).runs);
    last = { ...r.value, results, now, worse };
    const total = [...now.values()].reduce((s, c) => s + c.right, 0);
    console.log(`  ${total} of ${[...now.values()].reduce((s, c) => s + c.runs, 0)} runs right${worse.length ? `. Worse than before: ${worse.map(t => t.name).join(', ')}` : ''}`);
    if (sum(now) > sum(first) && (!best || worse.length < best.worse.length || (worse.length === best.worse.length && sum(now) > sum(best.now)))) best = last;
    if (best === last && !worse.length && weak.every(t => now.get(t.name).right === now.get(t.name).runs)) break;
  }
  if (!best || best.worse.length > 1) { for (const n of notes) console.log('Note: ' + n); console.log(`\nNo change made ${model} better${best ? ' without harm to other tasks' : ''}. Your text stays as it is.\nClaude usage: $${spent.toFixed(2)}`); return; }

  const unseen = [];
  if (twins.length && !stopped) {
    console.log('\nNow the new cases, with the old text and with the new one.');
    const a = await go(test, twins), b = await go(best.test, twins);
    for (const t of twins) unseen.push({ task: t.name, request: t.request, expected: t.expected, before: count(t, a), after: count(t, b) });
    if (stopped) notes.push(`Stopped at $${spent.toFixed(2)}, before the new cases were done. Raise --max-cost to finish.`);
  }
  const report = { made_with: `Just API ${VERSION}`, date: new Date().toISOString(), test: test.name || 'My agent', model, writer, runs_per_task: runs, spent_usd: Math.round(spent * 10000) / 10000, changes: best.changes.map(c => (c.where === 'instructions' ? c : { ...c, old: describe(test.source, c.where).text })), tasks: tasks.map(t => ({ task: t.name, before: first.get(t.name), after: best.now.get(t.name) })), unseen, notes: [...notes, ...best.worse.map(t => `"${t.name}" was right every time before and is not with the new text. Look at it before you use the change.`), ...Object.entries(best.not_text).map(([t, w]) => `${t}: ${w}`)] };
  const raw = JSON.parse(readFileSync(test.path, 'utf8'));
  writeFileSync(at('improve.json'), JSON.stringify(report, null, 1));
  writeFileSync(at('improve.html'), improvedHtml(report));
  writeFileSync(at('improved-instructions.txt'), best.test.instructions);
  writeFileSync(at('improved.json'), JSON.stringify({ ...raw, instructions: '@' + named(test.path, 'improved-instructions.txt'), ...(Object.keys(best.test.describe).length && { describe: best.test.describe }), tasks: [...raw.tasks, ...twins] }, null, 2) + '\n');
  const add = (list, k) => `${list.reduce((s, x) => s + x[k].right, 0)} of ${list.reduce((s, x) => s + x[k].runs, 0)}`;
  console.log(`\n${model}, runs right`);
  console.log(`  your tasks: ${add(report.tasks, 'before')} before, ${add(report.tasks, 'after')} after`);
  if (unseen.length) console.log(`  new cases:  ${add(unseen, 'before')} with the old text, ${add(unseen, 'after')} with the new one`);
  console.log(`\nWhat to change:`);
  for (const c of report.changes) console.log(`- ${c.where === 'instructions' ? 'Instructions' : c.where}: ${c.add ? 'add ' : ''}"${c.add || c.new || c.description}"\n  ${c.because || ''}`);
  for (const n of report.notes) console.log('Note: ' + n);
  console.log(`\nReport: ${at('improve.html')}\nTo compare both models with the new text: just-api run ${at('improved.json')}\nClaude usage: $${spent.toFixed(2)}`);
}
