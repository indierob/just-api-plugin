// The report as one HTML file with nothing to load from the network.
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const money = c => (c == null ? 'n/a' : '$' + (c * 1000).toFixed(2));
const COLOR = { move: '#17633f', 'check, then move': '#8a5a00', 'look, then move': '#8a5a00', 'fix, then move': '#8a5a00', 'fix first': '#8a5a00', keep: '#a3262a', unclear: '#555', 'no result': '#555' };
const NAME = { move: 'Move it', 'check, then move': 'Check the extra fields, then move it', 'look, then move': 'Look at the old outcome, then move it', 'fix, then move': 'Fix the API document, then move it', 'fix first': 'Fix first', keep: 'Keep it', unclear: 'Unclear', 'no result': 'No result' };

const CSS = `:root{color-scheme:light}body{font:16px/1.55 system-ui,sans-serif;overflow-wrap:anywhere;color:#1c1b19;background:#fff;max-width:820px;margin:0 auto;padding:40px 20px 80px}
h1{font-size:30px;line-height:1.2;margin:4px 0 10px}h2{font-size:20px;margin:0}h3{font-size:15px;margin:18px 0 4px}p,ul{margin:6px 0}small{color:#5c5953;font-size:14px}
td,th{overflow-wrap:normal}table{border-collapse:collapse;width:100%;margin:22px 0}th,td{text-align:left;padding:9px 12px 9px 0;border-bottom:1px solid #dedad2;vertical-align:top}th{font-size:14px}td.n{white-space:nowrap}
section{border-top:1px solid #dedad2;padding:24px 0}b.v{display:block;margin:4px 0}code{font:13.5px ui-monospace,monospace;overflow-wrap:anywhere}blockquote{margin:8px 0;padding:10px 14px;background:#f5f3ee;white-space:pre-wrap;overflow-wrap:anywhere}ul{padding-left:20px}.scroll{overflow-x:auto}summary{cursor:pointer}`;

function headline(r) {
  const known = r.verdicts.filter(v => v.large.cost != null && v.small.cost != null), moved = known.filter(v => v.verdict === 'move');
  const all = known.reduce((s, v) => s + v.large.cost, 0), after = known.reduce((s, v) => s + (v.verdict === 'move' ? v.small.cost : v.large.cost), 0);
  const n = r.verdicts.length;
  if (!moved.length) return { title: `None of the ${n} tasks can move to ${r.models.small} yet`, all, after };
  return { title: `${moved.length} of ${n} tasks can move to ${r.models.small}`, all, after, saving: all ? Math.round((1 - after / all) * 100) : 0 };
}

export function html(r) {
  const h = headline(r), S = esc(r.models.small), L = esc(r.models.large);
  const outcomeOf = v => (!v.expected ? '' : v.kind === 'answer' ? `<p>${esc(v.expected.answer)}</p>` : v.expected.writes.length ? `<ul>${v.expected.writes.map(w => `<li><code>${esc(w.call)}</code> with <code>${esc(JSON.stringify(w.with))}</code></li>`).join('')}</ul>` : `<p>No change${v.expected.asks ? ', and a question to the person' : ''}.</p>`);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(r.test)}: ${esc(h.title)}</title><style>
${CSS}
</style></head><body>
<small>${esc(r.test)}, ${esc(r.date.slice(0, 10))}</small><h1>${esc(h.title)}</h1>
<p>${h.saving ? `If each task ran equally often, moving ${h.after < h.all ? 'them' : 'it'} would cut the model cost by ${h.saving}%: from ${money(h.all)} to ${money(h.after)} for 1,000 rounds of all ${r.verdicts.length} tasks.` : h.all ? `Model cost today for 1,000 rounds of all tasks: ${money(h.all)}.` : ''} Each task ran ${r.runs_per_task} times on each model, on a copy of the API.</p>
<div class="scroll"><table><thead><tr><th>Task</th><th>${S}</th><th>${L}</th><th>Verdict</th></tr></thead><tbody>
${r.verdicts.map(v => `<tr><td>${esc(v.task)}</td><td class="n">${v.small.right ?? '?'}/${v.small.runs}<br><small>${money(v.small.cost)}</small></td><td class="n">${v.large.right ?? '?'}/${v.large.runs}<br><small>${money(v.large.cost)}</small></td><td><b style="color:${COLOR[v.verdict]}">${NAME[v.verdict]}</b></td></tr>`).join('\n')}
</tbody></table></div><small>Right outcomes, and model cost per 1,000 requests at list prices${r.priced_by ? '' : ', as Claude Code reports it'}. Your own caching and prompt length change the cost</small>
${r.notes.length ? `<h3>Notes on this test</h3><ul>${r.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
${r.verdicts.map(v => `<section><h2>${esc(v.task)}</h2><b class="v" style="color:${COLOR[v.verdict]}">${NAME[v.verdict]}</b><p>${esc(v.reason)}</p>${v.large.errors + v.small.errors ? `<p>${v.large.errors + v.small.errors} runs ended with an error and are not counted.</p>` : ''}
<h3>The request</h3><blockquote>${esc(v.request)}</blockquote>${v.expected ? `<h3>The right outcome</h3>${outcomeOf(v)}<small>From ${esc(v.expected_from)}${v.expected_from === 'test file' ? '' : '. Check that it is right before you move this task'}</small>` : ''}
${v.failure ? `<h3>What ${esc(v.failure.model)} did instead</h3><ul>${v.failure.why.map(w => `<li>${esc(w)}</li>`).join('')}</ul><p>What it said at the end:</p><blockquote>${esc(v.failure.said)}</blockquote><details><summary>Its ${v.failure.calls.length} calls</summary><ul>${v.failure.calls.map(c => `<li><code>${esc(c.call)} ${esc(JSON.stringify(c.input))}</code> ${c.status}${c.cut ? ', more rows were left' : ''}</li>`).join('')}</ul></details>` : ''}</section>`).join('\n')}
<section><h2>What this does not show</h2><p>The agent worked on a copy of the API with invented records. ${r.runs_per_task} runs show large differences, not rare failures. The wording of messages was not judged. Watch the first days after you move a task.</p></section>
<small>${esc(r.made_with)}, <a href="https://just-api.ai/runner">just-api.ai</a></small></body></html>`;
}

// The report of `improve`: what to change in the text, and what it did.
export function improvedHtml(r) {
  const M = esc(r.model), add = (list, k) => [list.reduce((s, x) => s + x[k].right, 0), list.reduce((s, x) => s + x[k].runs, 0)], a = add(r.tasks, 'before'), b = add(r.tasks, 'after'), ua = add(r.unseen, 'before'), ub = add(r.unseen, 'after');
  const table = (list, x, y) => `<div class="scroll"><table><thead><tr><th>Task</th><th>${x}</th><th>${y}</th></tr></thead><tbody>${list.map(t => `<tr><td>${esc(t.task)}</td><td class="n">${t.before.right}/${t.before.runs}</td><td class="n">${t.after.right}/${t.after.runs}</td></tr>`).join('')}</tbody></table></div>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(r.test)}: what to change in the text</title><style>
${CSS}
</style></head><body>
<small>${esc(r.test)}, ${esc(r.date.slice(0, 10))}</small><h1>${M} got ${b[0]} of ${b[1]} runs right with the new text, ${a[0]} of ${a[1]} before</h1>
${r.unseen.length ? `<p>On new cases that were not used to write the text, it got ${ub[0]} of ${ub[1]} right, and ${ua[0]} of ${ua[1]} with the old text.</p>` : ''}
<section><h2>What to change</h2>${r.changes.map(c => `<h3>${c.where === 'instructions' ? (c.add ? 'Add to the instructions' : 'In the instructions') : `New description of <code>${esc(c.where)}</code>`}</h3>${c.old ? `<p>Now:</p><blockquote>${esc(c.old)}</blockquote><p>New:</p>` : ''}<blockquote>${esc(c.add || c.new || c.description)}</blockquote>${c.because ? `<p>${esc(c.because)}</p>` : ''}`).join('')}<p>Read each sentence before you use it. ${esc(r.writer)} wrote them from the runs that went wrong, and a sentence can state a rule that your company does not have.</p></section>
<section><h2>Your tasks</h2>${table(r.tasks, 'Before', 'After')}<small>Runs with the right outcome</small></section>
${r.unseen.length ? `<section><h2>New cases</h2><p>${esc(r.writer)} wrote one new case of each task that had gone wrong, with other records. Check that the outcomes are right.</p>${table(r.unseen, 'Old text', 'New text')}${r.unseen.map(t => `<details><summary>${esc(t.task)}</summary><blockquote>${esc(t.request)}</blockquote><p>The right outcome:</p><p><code>${esc(JSON.stringify(t.expected))}</code></p></details>`).join('')}</section>` : ''}
${r.notes.length ? `<section><h2>Notes</h2><ul>${r.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></section>` : ''}
<section><h2>What this does not show</h2><p>The agent worked on a copy of the API with invented records. ${r.runs_per_task} runs per task show large differences, not rare failures.</p></section>
<small>${esc(r.made_with)}, <a href="https://just-api.ai/runner">just-api.ai</a></small></body></html>`;
}

// The report of `commits`: which of your own past changes the small model can make.
export function commitsHtml(r) {
  const S = esc(r.names.small), L = esc(r.names.large), usd = x => (x == null ? 'n/a' : '$' + x.toFixed(3));
  const cell = s => `<td class="n">${s.runs ? `${s.right}/${s.runs}` : 'error'}<br><small>${usd(s.cost)}${s.seconds ? `, ${s.seconds} s` : ''}</small></td>`;
  const colour = c => (!c.small.runs ? COLOR.unclear : c.small.right === c.small.runs ? COLOR.move : c.small.right ? COLOR['fix first'] : COLOR.keep);
  const word = c => (!c.small.runs ? 'No result' : c.small.right === c.small.runs ? `${S} can do it` : c.small.right ? `${S} did it in some runs` : c.large.right ? `Needs ${L}` : 'Neither model did it');
  const pre = d => `<pre>${esc(d) || '(nothing)'}</pre>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(r.project)}: ${esc(r.headline)}</title><style>
${CSS}
pre{font:13px/1.5 ui-monospace,monospace;background:#f5f3ee;padding:12px 14px;overflow:auto;max-height:480px;white-space:pre;overflow-wrap:normal}</style></head><body>
<small>${esc(r.project)}, ${esc(r.date.slice(0, 10))}</small><h1>${esc(r.headline)}</h1><p>${esc(r.advice)}</p>
<p>Both models got your project as it was before each commit, with the commit message and the tests of that commit. A run counts when <code>${esc(r.command)}</code> ends without an error afterwards, with your tests.</p>
<div class="scroll"><table><thead><tr><th>Commit</th><th>${S}</th><th>${L}</th><th></th></tr></thead><tbody>
${r.commits.map(c => `<tr><td>${esc(c.subject)}<br><small>${esc(c.sha.slice(0, 8))}, ${c.lines} lines in ${c.source.length} ${c.source.length === 1 ? 'file' : 'files'}</small></td>${cell(c.small)}${cell(c.large)}<td><b style="color:${colour(c)}">${word(c)}</b></td></tr>`).join('\n')}
</tbody></table></div><small>Runs in which all tests passed, and the mean cost and time of a run, as Claude Code reports it</small>
${r.stopped ? '<p>The test stopped at the cost limit, before all runs were done.</p>' : ''}
${r.commits.map(c => `<section><h2>${esc(c.subject)}</h2><b class="v" style="color:${colour(c)}">${word(c)}</b>${c.body ? `<blockquote>${esc(c.body)}</blockquote>` : ''}
${c.sample?.tests ? `<h3>The tests after a run of ${S}</h3>${pre(c.sample.tests)}` : ''}${c.sample?.error ? `<p>${esc(c.sample.error)}</p>` : ''}${c.sample?.restored?.length ? `<p>${S} also changed ${c.sample.restored.map(f => `<code>${esc(f)}</code>`).join(', ')}. Your versions were put back before the tests ran.</p>` : ''}
${c.sample?.diff !== undefined ? `<details><summary>What ${S} wrote</summary>${pre(c.sample.diff)}</details>` : ''}<details><summary>What your commit did</summary>${pre(c.yours)}</details></section>`).join('\n')}
<section><h2>What this does not show</h2><p>Passing tests do not make good code. Read what ${S} wrote next to your own commit. The tests were there before the change, which makes a task clearer than most requests. ${r.runs_per_commit === 1 ? 'One run for each commit shows a tendency. Use <code>--runs 3</code> to see how steady it is.' : `${r.runs_per_commit} runs show large differences, not rare failures.`}</p>
${r.skipped.length ? `<details><summary>${r.skipped.length} ${r.skipped.length === 1 ? 'commit was' : 'commits were'} left out</summary><ul>${r.skipped.map(s => `<li>${esc(s.sha.slice(0, 8))} ${esc(s.subject)}: ${esc(s.why)}</li>`).join('')}</ul></details>` : ''}</section>
${r.more > 0 ? `<section><h2>${r.more} more ${r.more === 1 ? 'commit' : 'commits'} to test</h2><p>That many of your last commits also changed code and tests together. The free version tests 2 per run. <a href="https://just-api.ai/runner">A license</a> covers all of them, for every repository of your company, and costs $99 once. The command <code>just-api trial</code> takes the limit away for 14 days, free.</p></section>` : ''}
<small>${esc(r.made_with)}, <a href="https://just-api.ai/own-commits">just-api.ai</a></small></body></html>`;
}

// The report of `bugs`: which past bugs each model would have named in a review.
export function bugsHtml(r) {
  const S = esc(r.names.small), L = esc(r.names.large), J = esc(r.names.judge), R = esc(r.names.reader), usd = x => (x == null ? 'n/a' : '$' + x.toFixed(3)), few = r.runs_per_bug === 1;
  const word = s => (!s.runs ? 'No verdict' : few ? (s.named ? 'Named it' : 'Missed it') : `${s.named}/${s.runs}`), colour = s => (!s.runs ? COLOR.unclear : s.named === s.runs ? COLOR.move : s.named ? COLOR['fix first'] : COLOR.keep);
  const cell = s => `<td class="n"><b style="color:${colour(s)}">${word(s)}</b><br><small>${usd(s.cost)}</small></td>`;
  const md = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
  const list = fs => `<ul>${fs.map(f => `<li>${f.names_it ? '<b>Names it:</b> ' : ''}<code>${esc(f.file)}${f.line ? ':' + esc(f.line) : ''}</code> ${md(f.problem)}</li>`).join('')}</ul>`;
  const review = (v, i, all) => { const m = v.model === r.models.small ? S : L, same = all.filter(x => x.model === v.model); return `<h3>${m}${same.length > 1 ? `, review ${same.indexOf(v) + 1}` : ''}</h3>${v.error ? `<p>${esc(v.error)}</p>` : v.findings.length ? list([...v.findings].sort((a, b) => Boolean(b.names_it) - Boolean(a.names_it))) : '<p>No remarks.</p>'}`; };
  const mean = k => { const x = r.bugs.map(b => b[k].remarks).filter(n => n != null); return x.length ? (x.reduce((a, b) => a + b, 0) / x.length).toFixed(1) : 'n/a'; };
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(r.project)}: ${esc(r.headline)}</title><style>
${CSS}
pre{font:13px/1.5 ui-monospace,monospace;background:#f5f3ee;padding:12px 14px;overflow:auto;max-height:480px;white-space:pre;overflow-wrap:normal}</style></head><body>
<small>${esc(r.project)}, ${esc(r.date.slice(0, 10))}</small><h1>${esc(r.headline)}</h1><p>${esc(r.advice)}</p>
<p>These are bugs that your project has fixed. For each one, both models reviewed the commit that had brought it in, with the project as it was on that day. They did not know that there was a bug.</p>
<div class="scroll"><table><thead><tr><th>Bug</th><th>${S}</th><th>${L}</th></tr></thead><tbody>
${r.bugs.map(b => `<tr><td>${md(b.bug)}<br><small>Came with ${esc(b.brought_in_by.sha.slice(0, 8))}, fixed ${b.days === 0 ? 'the same day' : b.days === 1 ? 'one day later' : `${b.days} days later`} in ${esc(b.fix.sha.slice(0, 8))}</small></td>${cell(b.small)}${cell(b.large)}</tr>`).join('\n')}
</tbody></table></div><small>${few ? 'One review by each model' : `Reviews that named the bug, of ${r.runs_per_bug}`}, and what a review cost, as Claude Code reports it. ${S} made ${mean('small')} remarks per review and ${L} ${mean('large')}</small>
${r.stopped ? '<p>The test stopped at the cost limit, before everything was done.</p>' : ''}
${r.bugs.map(b => `<section><h2>${md(b.brought_in_by.subject)}</h2><p>${md(b.bug)}</p>${b.unjudged ? `<p>${R} gave no verdict: ${esc(b.unjudged)}</p>` : ''}
${[...b.reviews].sort((x, y) => (y.model === r.models.small) - (x.model === r.models.small)).map(review).join('\n')}
<details><summary>How it was fixed: ${md(b.fix.subject)}</summary><pre>${esc(b.repair)}</pre></details></section>`).join('\n')}
<section><h2>What this does not show</h2><ul>
<li>${J} decided which bugs count, and ${R} which remarks name them. Read the remarks before you rely on a number.</li>
<li>Remarks that do not name the bug can still be right, or wrong. Nobody checked them.</li>
<li>These bugs were found and fixed in a few lines. Others may be harder to see.</li>
${few ? '<li>A second review can give another result. <code>--runs 3</code> shows how steady it is.</li>' : ''}</ul>
<details><summary>The request to the reviewers</summary><blockquote>${esc(r.request)}</blockquote></details>
${r.left_out.length ? `<details><summary>${r.left_out.length} ${r.left_out.length === 1 ? 'fix was' : 'fixes were'} left out</summary><ul>${r.left_out.map(s => `<li>${esc(s.sha.slice(0, 8))} ${esc(s.subject)}: ${esc(s.why)}</li>`).join('')}</ul></details>` : ''}</section>
${r.more > 0 ? `<section><h2>${r.more} more ${r.more === 1 ? 'fix' : 'fixes'} to look at</h2><p>That many of your last fixes also lead back to one commit. The free version tests 2 bugs per run. <a href="https://just-api.ai/runner">A license</a> covers all of them, for every repository of your company, and costs $99 once. The command <code>just-api trial</code> takes the limit away for 14 days, free.</p></section>` : ''}
<small>${esc(r.made_with)}, <a href="https://just-api.ai/own-bugs">just-api.ai</a></small></body></html>`;
}
