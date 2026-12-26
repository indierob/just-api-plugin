// `just-api bugs`: takes bugs that were fixed in a repository, finds the commits that had brought them in, and checks which model would have named them in a review.
// The models only read. No code of the project runs.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { inside, isSource, literal, LOG, nice, quiet, run } from './commits.mjs';
import { bugsHtml } from './report.mjs';

const FIX = /\b(bug|bugs|bugfix|hotfix|fix|fixes|fixed|fixing|regression|regressed|crash|crashes|broken|incorrect|incorrectly|wrong|wrongly|leak|leaks|race|deadlock|overflow|must not|should not|shouldn't|no longer)\b/i;
const NOT = /^revert|\b(typos?|lint|linter|eslint|prettier|format(ting)?|docs?|documentation|readme|changelog|comments?|spelling|ci|workflow|deps|bump|flaky|tests?)\b|^(docs|test|tests|ci|chore|style|build)(\(|:)/i;
// Files that a reviewer would not read line by line.
const SKIP = ['*.lock', '*lock.json', '*lock.yaml', '*.min.js', '*.min.css', '*.map', '*.snap', '*.svg'].map(f => `:(exclude)${f}`);
const WORDS = l => l.replace(/^[-\s]+/, '').replace(/^(\/\/|#|\*|\/\*|--).*$/, '').replace(/[^\p{L}\p{N}]/gu, '').length > 1;

export const REQUEST = `Find mistakes in the change: code that behaves wrongly, crashes, breaks something that worked before, or gets slow in a way users notice. Take every changed function in turn. Read what calls it and what it calls, and think through empty, missing, unusual and hostile input, and every platform and version the project supports. Report every real problem, not only the worst one. Leave out style, names, missing tests and missing documentation. Report only what you are sure is a real problem.`;
const message = c => c.subject + (c.body ? '\n\n' + c.body : '');
export const reviewText = (request, c, diff) => `Review this pull request. The project is in the current folder, with the change already applied.

${request.trim()}

Answer with JSON only, the most serious problem first, and an empty list when you find nothing:
{"findings": [{"file": "path", "line": 12, "problem": "one or two sentences: what goes wrong, and when"}]}

The message of the change:
${message(c)}

The change:
${diff}`;

export const SYSTEM = 'You compare changes of a software project. You answer with one JSON object and nothing else.';
export const traceText = (old, oldDiff, fix, fixDiff) => `Here are two commits of the same project. The later one changes lines that the earlier one wrote.

THE EARLIER COMMIT
${message(old)}

${oldDiff}

THE LATER COMMIT
${message(fix)}

${fixDiff}

Answer with JSON only:
{"bug": "one or two sentences: what went wrong because of the earlier code, and when", "mistake": true or false, "came_with_it": true or false, "visible": true or false}

mistake: the later commit corrects something that went wrong for people who use the code. False for a new feature, a change of mind, a faster or cleaner version of code that worked, and for complaints of a linter.
came_with_it: the wrong behaviour came with the earlier commit. False if this part of the project already behaved in the same wrong way before, for instance when the earlier commit only moved or reworded the code, or repaired a part of the problem. False also if the code was right and something outside it changed later. True for new code, even if it repeats a mistake that exists elsewhere in the project.
visible: somebody who reads the earlier commit and the project as it was then could have noticed it. False if that takes knowledge from outside, such as a report from a user or a new version of a library.`;

export const judgeText = (bug, fix, fixDiff, remarks) => `A change brought this bug into a project:
${bug}

It was repaired later, like this:
${message(fix)}

${fixDiff}

Reviewers of the first change made these remarks:
${remarks.map((r, i) => `${i + 1}. ${r.file}${r.line ? ':' + r.line : ''} ${r.problem}`).join('\n')}

Which remarks name this bug? A remark names it when it describes the same mistake, even in other words or with another example, so that somebody who acts on the remark would have repaired this bug. A remark about another mistake in the same lines does not name it. Neither does a remark that only calls the place risky.

Answer with JSON only: {"names": [the numbers of those remarks]}`;

// The last JSON object in an answer that has the given key.
export function answer(text, key) {
  const s = String(text || '');
  for (const m of [...s.matchAll(new RegExp(`\\{\\s*"${key}"`, 'g'))].reverse()) {
    for (let end = s.lastIndexOf('}'); end > m.index; end = s.lastIndexOf('}', end - 1)) try { return JSON.parse(s.slice(m.index, end + 1)); } catch {}
  }
  return null;
}

// Commits that say they repair something, and that change only a few lines of code.
export function fixes(log, { most = 20, files = 3 } = {}) {
  return log.split('\x01').slice(1).map(part => {
    const [sha, subject, body, stat] = part.split('\x02');
    const changed = stat.trim().split('\n').filter(Boolean).map(l => l.split('\t')).map(([a, d, f]) => ({ file: f, added: Number(a) || 0, gone: Number(d) || 0 }));
    const source = changed.filter(c => isSource(c.file) && c.gone);
    return { sha, subject, body: clean(body), source: source.map(c => c.file), gone: source.reduce((s, c) => s + c.gone, 0) };
  }).filter(c => FIX.test(c.subject) && !NOT.test(c.subject) && c.source.length && c.source.length <= files && c.gone <= most);
}
// Sorts the remarks at the end. In our test it agreed with our own reading in 346 of 351 cases, and Sonnet in 343, at 18 times the cost.
const READER = 'haiku';
const clean = body => body.replace(/^[A-Z][A-Za-z-]+-by: .*$/gm, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 3000);

// The commit that wrote most of the lines a fix removes or changes.
async function origin(git, c, ignore) {
  const diff = (await git(['show', '--format=', '-U0', '--no-renames', c.sha, '--', ...c.source.map(literal)])).out, by = new Map();
  let total = 0;
  const asks = [];
  // Every line of the change itself starts with + or -, so "diff --git" and "@@" at the start of a line are always git's own.
  for (const one of diff.split(/^diff --git .*\n/m).slice(1)) {
    const [head, ...hunks] = one.split(/^(?=@@ )/m), file = head.match(/^--- (?:a\/)?(.*?)\t?$/m)?.[1];
    for (const part of hunks) {
      const m = part.match(/^@@ -(\d+)(?:,(\d+))? /), n = Number(m[2] ?? 1);
      if (n) asks.push([file, Number(m[1]), n, part.split('\n').filter(l => l.startsWith('-')).map(WORDS)]);
    }
  }
  for (const [f, at, n, counts] of asks) {
    const b = await git(['blame', '-w', '-s', '-l', ...ignore, '-L', `${at},+${n}`, `${c.sha}^`, '--', f]);
    b.out.split('\n').filter(Boolean).forEach((l, i) => { if (!counts[i]) return; total++; const sha = l.split(' ')[0]; by.set(sha, (by.get(sha) || 0) + 1); });
  }
  const [sha, n] = [...by].sort((a, b) => b[1] - a[1])[0] || [];
  // "^" marks the first commit of the history, "?" and "*" lines that git could not trace.
  return sha && /^[0-9a-f]+$/.test(sha) && n * 2 > total ? sha : null;
}

export async function bugs({ VERSION, FREE, choose, claude, fail, flag, licensed, needs }) {
  const cwd = process.cwd(), git = (args, opts) => run('git', [...quiet, ...args], { cwd: root, ...opts });
  let root = cwd;
  const top = await git(['rev-parse', '--show-toplevel']);
  if (top.code) fail('Start this inside a git repository.');
  const prefix = (await git(['rev-parse', '--show-prefix'])).out.trim() || '.';
  root = top.out.trim();
  if ((await git(['rev-parse', '--is-shallow-repository'])).out.trim() === 'true') console.log('This is a shallow clone, so older commits are missing. "git fetch --unshallow" brings them.\n');
  const want = Number(flag('count', 10)), runs = Number(flag('runs', 1)), parallel = Number(flag('parallel', 4)), cap = Number(flag('max-cost', 5)), lines = Number(flag('max-lines', 400));
  if (![want, runs, parallel].every(n => Number.isInteger(n) && n > 0) || !(cap > 0) || !(lines > 0)) fail('--count, --runs and --parallel must be whole numbers from 1, --max-cost and --max-lines numbers above 0.');
  const models = { large: flag('large', 'sonnet'), small: flag('small', 'haiku') }, judge = flag('judge', 'sonnet');
  if (models.large === models.small) fail('Name two different models with --large and --small.');
  const own = flag('request');
  if (own && !existsSync(own)) fail(`There is no file ${own}.`);
  const request = own ? readFileSync(own, 'utf8') : REQUEST;

  const log = await git(['log', '--no-merges', '--min-parents=1', '--no-renames', '--numstat', '--format=' + LOG, '-n', flag('look-back', '1000'), ...(flag('from') ? [flag('from')] : []), '--', prefix]);
  if (log.code) fail('git could not read the history: ' + log.err.slice(0, 200));
  const all = fixes(log.out);
  if (!all.length) fail('None of the last commits says that it fixes something in a few lines of code. Look further back with --look-back 5000.');
  const list = process.argv.includes('--list');
  let count = want, free = false;
  if (!list && count > FREE) { const l = await licensed(); if (l.why) console.log(l.why); if (!l.ok) { count = FREE; free = true; console.log(`Testing ${FREE} bugs. More ${needs(l)}\n`); } }

  console.log('Looking for fixes and for the commits that had brought the bugs in.');
  const ignore = existsSync(join(root, '.git-blame-ignore-revs')) ? ['--ignore-revs-file', join(root, '.git-blame-ignore-revs')] : [];
  const pairs = [], seen = new Set(), enough = list ? want : free ? 40 : want * 4;
  for (const c of all) {
    if (pairs.length >= enough) break;
    const sha = await origin(git, c, ignore);
    if (!sha || seen.has(sha)) continue;
    seen.add(sha);
    const [head, stat] = (await git(['show', '--no-renames', '--numstat', '--format=%H%x02%s%x02%b%x02%P%x02%ct%x03', sha, '--'])).out.split('\x03'), [, subject, body, parents, time] = head.split('\x02');
    const size = stat.trim().split('\n').map(l => l.split('\t')).filter(([, , f]) => f && isSource(f)).reduce((s, [a, d]) => s + (Number(a) || 0) + (Number(d) || 0), 0);
    if (!parents || parents.includes(' ') || size > lines) continue;
    const diff = async x => (await git(['show', '--format=', '--no-renames', x, '--', '.', ...SKIP])).out, change = await diff(sha), repair = await diff(c.sha);
    if (change.length > 200000 || repair.length > 60000) continue;
    const later = Number((await git(['show', '-s', '--format=%ct', c.sha])).out);
    pairs.push({ fix: { sha: c.sha, subject: c.subject, body: c.body, diff: repair }, old: { sha, subject, body: clean(body), diff: change }, lines: size, days: Math.max(0, Math.round((later - Number(time)) / 86400)) });
    if (list) console.log(`  ${c.sha.slice(0, 8)} ${c.subject.slice(0, 80)}\n      came with ${sha.slice(0, 8)} ${subject.slice(0, 80)}`);
  }
  if (!pairs.length) fail('No fix leads back to one small commit. Try --look-back 5000 or --max-lines 1000.');
  if (list) { console.log(`\n${pairs.length} ${pairs.length === 1 ? 'fix leads' : 'fixes lead'} back to one commit. No model was called.\nWhen you start the test, ${nice(judge)} first checks each pair: was it a mistake, and did it really come with that commit?`); return; }

  let spent = 0, stopped = false;
  const over = () => spent >= cap && (stopped = true), room = realpathSync(mkdtempSync(join(tmpdir(), 'just-api-bugs-')));
  process.on('exit', () => rmSync(room, { recursive: true, force: true }));
  process.on('SIGINT', () => process.exit(130));
  const each = async (jobs, work) => { const todo = [...jobs]; await Promise.all(Array.from({ length: Math.min(parallel, todo.length) }, async () => { while (todo.length && !over()) await work(todo.shift()); })); };
  const think = async (text, key, model = judge) => { const r = await claude(['-p', ...choose(model), '--tools', '', '--system-prompt', SYSTEM], { input: text, timeout: 600000 }); spent += r.total_cost_usd || 0; return r.is_error ? { error: String(r.result).slice(0, 300) } : answer(r.result, key) || { error: 'No answer in the form asked for.' }; };

  // Which pairs are real bugs that came with that commit? Checks a few at a time, so that nothing is paid for pairs nobody needs.
  const found = [], left = [];
  let at = 0, first;
  while (found.length < count && at < pairs.length && !over()) {
    const batch = pairs.slice(at, at += Math.max(count - found.length, 2));
    await each(batch, async p => { Object.assign(p, { trace: await think(traceText(p.old, p.old.diff, p.fix, p.fix.diff), 'bug') }); });
    for (const p of batch) {
      const t = p.trace, what = `${p.fix.sha.slice(0, 8)} ${p.fix.subject.slice(0, 80)}`;
      if (!t) continue;
      const why = t.error ? (first ??= t.error, 'No verdict: ' + t.error) : !t.mistake ? 'Not the repair of a mistake.' : !t.came_with_it ? 'The bug was older than the commit that wrote these lines.' : !t.visible ? 'Nobody could have seen it in the change.' : '';
      if (why) { left.push({ sha: p.fix.sha, subject: p.fix.subject, why }); console.log(`  skip  ${what}\n        ${why}`); }
      else if (found.length < count) { found.push(p); console.log(`  take  ${what}\n        came with ${p.old.sha.slice(0, 8)} ${p.old.subject.slice(0, 80)}`); }
    }
    if (first && !found.length && left.length >= 4 && left.every(l => l.why.startsWith('No verdict'))) fail(`\nClaude did not answer: ${first}`);
  }
  if (!found.length) fail(`\nNo bug can be used for this test.${stopped ? ` The limit of $${cap} was reached.` : ' Try --look-back 5000 or --max-lines 1000.'}`);

  // The project as it was right after the commit that brought the bug in, without its history.
  const rules = { permissions: { deny: [inside('Read', root)] } };
  let made = 0;
  async function review(p, model) {
    const dir = join(room, String(++made)), index = dir + '.index', env = { ...process.env, GIT_INDEX_FILE: index };
    mkdirSync(dir);
    try {
      const t = await git(['read-tree', p.old.sha], { env }), w = t.code ? t : await git(['checkout-index', '-a', '--prefix=' + dir + '/'], { env });
      if (w.code) return { error: 'git could not write the copy: ' + w.err.slice(0, 200), cost: 0 };
      const memory = ['CLAUDE.md', '.claude/CLAUDE.md'].map(f => join(dir, f)).find(existsSync), start = Date.now();
      const a = await new Promise(done => {
        const s = spawn('claude', ['-p', ...choose(model), '--tools', 'Read', 'Grep', 'Glob', '--allowedTools', inside('Read', dir), '--setting-sources', '', '--strict-mcp-config', '--settings', JSON.stringify(rules), '--permission-mode', 'dontAsk', '--no-session-persistence', '--output-format', 'json', ...(memory ? ['--append-system-prompt', readFileSync(memory, 'utf8').slice(0, 60000)] : [])], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] });
        let out = '', err = '', late = false;
        const timer = setTimeout(() => { late = true; s.kill(); }, 900000);
        s.stdout.on('data', d => { out += d; }); s.stderr.on('data', d => { err += d; }); s.stdin.on('error', () => {});
        s.on('error', e => { clearTimeout(timer); done({ is_error: true, result: e.code === 'ENOENT' ? 'Claude Code is not installed. See https://code.claude.com/docs' : e.message }); });
        s.on('close', () => { clearTimeout(timer); try { done(JSON.parse(out)); } catch { done({ is_error: true, result: late ? 'No answer in time.' : (err || out).slice(0, 400) }); } });
        s.stdin.end(reviewText(request, p.old, p.old.diff));
      });
      const r = { cost: a.total_cost_usd || 0, seconds: Math.round((Date.now() - start) / 1000) }, f = answer(a.result, 'findings')?.findings;
      if (a.is_error || !Array.isArray(f)) return { ...r, error: a.is_error ? String(a.result).slice(0, 300) : 'No list of findings in the answer.' };
      return { ...r, findings: f.filter(x => x?.problem).map(x => ({ file: String(x.file ?? ''), line: x.line ?? null, problem: String(x.problem) })) };
    } finally { rmSync(dir, { recursive: true, force: true }); rmSync(index, { force: true }); }
  }
  const jobs = found.flatMap(p => Array.from({ length: runs }, () => [models.small, models.large].map(m => [p, m])).flat()), total = jobs.length;
  let n = 0;
  console.log(`\n${many(found.length)}, ${runs} ${runs === 1 ? 'review' : 'reviews'} each by ${models.small} and ${models.large}. Stops starting new reviews at $${cap} of Claude usage.`);
  await each(jobs, async ([p, m]) => {
    const r = await review(p, m);
    spent += r.cost; (p.reviews ??= []).push({ model: m, ...r });
    console.log(`${String(++n).padStart(3)}/${total}  ${m.padEnd(8)} ${r.error ? 'ERROR ' + r.error.slice(0, 120) : `${r.findings.length} ${r.findings.length === 1 ? 'remark ' : 'remarks'}`}  ${p.old.sha.slice(0, 8)} ${p.old.subject.slice(0, 60)}  $${r.cost.toFixed(3)}`);
  });
  const done = found.flatMap(p => p.reviews || []);
  if (done.every(r => r.error)) fail(`\nEvery review failed. First error: ${done[0]?.error}`);

  // All remarks on one change go to the judge together, without the name of the model.
  console.log(`\n${nice(READER)} compares the remarks with what was fixed.`);
  const limit = cap; let judged = [...found];
  await Promise.all(Array.from({ length: Math.min(parallel, judged.length) }, async () => {
    while (judged.length) {
      const p = judged.shift(), remarks = (p.reviews || []).filter(r => !r.error).flatMap(r => r.findings).sort((a, b) => a.problem.localeCompare(b.problem));
      if (!remarks.length) continue;
      let v = await think(judgeText(p.trace.bug, p.fix, p.fix.diff, remarks), 'names', READER);
      if (!Array.isArray(v.names)) v = await think(judgeText(p.trace.bug, p.fix, p.fix.diff, remarks), 'names', READER);
      if (Array.isArray(v.names)) for (const i of v.names) { if (remarks[i - 1]) remarks[i - 1].names_it = true; } else p.unjudged = v.error || 'No verdict.';
    }
  }));

  const report = { made_with: `Just API ${VERSION}`, date: new Date().toISOString(), project: root.split(sep).at(-1), models, judge, names: { small: nice(models.small), large: nice(models.large), judge: nice(judge), reader: nice(READER) }, runs_per_bug: runs, request, own_request: Boolean(own), spent_usd: Math.round(spent * 1e4) / 1e4, stopped, limit, left_out: left, ...(free && { more: pairs.length - at }), bugs: [] };
  for (const p of found) {
    const side = m => { const mine = (p.reviews || []).filter(r => r.model === m), ok = p.unjudged ? [] : mine.filter(r => !r.error); return { runs: ok.length, named: ok.filter(r => r.findings.some(f => f.names_it)).length, cost: ok.length ? ok.reduce((s, r) => s + r.cost, 0) / ok.length : null, seconds: ok.length ? Math.round(ok.reduce((s, r) => s + r.seconds, 0) / ok.length) : null, remarks: ok.length ? ok.reduce((s, r) => s + r.findings.length, 0) / ok.length : null }; };
    const { diff: d1, ...fix } = p.fix, { diff: d2, ...old } = p.old;
    report.bugs.push({ bug: p.trace.bug, fix, brought_in_by: old, lines: p.lines, days: p.days, small: side(models.small), large: side(models.large), ...(p.unjudged && { unjudged: p.unjudged }), repair: d1.slice(0, 40000), reviews: p.reviews || [] });
  }
  Object.assign(report, sums(report));
  writeFileSync(join(cwd, 'just-api-bugs.json'), JSON.stringify(report, null, 1));
  writeFileSync(join(cwd, 'just-api-bugs.html'), bugsHtml(report));
  console.log('');
  for (const b of report.bugs) console.log(`${models.small} ${b.small.named}/${b.small.runs}  ${models.large} ${b.large.named}/${b.large.runs}  ${b.fix.sha.slice(0, 8)} ${b.fix.subject.slice(0, 80)}`);
  console.log(`\n${report.headline}\n${report.advice}${stopped ? `\nStopped at $${spent.toFixed(2)}, before everything was done. Raise --max-cost to finish.` : ''}${report.more > 0 ? `\n\n${more(report.more)}` : ''}\n\nReport: ${join(cwd, 'just-api-bugs.html')}\nClaude usage: $${spent.toFixed(2)}`);
}

export const more = n => `${n} more ${n === 1 ? 'fix leads' : 'fixes lead'} back to one commit. The free version tests 2 bugs per run. A license covers all of them, for every repository of your company: $99 once, https://just-api.ai/runner. The command just-api trial takes the limit away for 14 days, free`;
const many = n => `${n} ${n === 1 ? 'bug' : 'bugs'}`;

export function sums(r) {
  const S = nice(r.models.small), L = nice(r.models.large), both = r.bugs.filter(b => b.small.runs && b.large.runs), n = both.length, usd = x => '$' + x.toFixed(x < 0.0995 ? 3 : 2);
  if (!n) return { headline: 'No bug has a verdict for both models.', advice: '' };
  const hit = s => s.named > 0, count = f => both.filter(f).length, mean = f => both.reduce((s, b) => s + f(b), 0) / n, share = s => both.reduce((x, b) => x + b[s].named, 0) / both.reduce((x, b) => x + b[s].runs, 0);
  const once = r.runs_per_bug === 1, small = count(b => hit(b.small)), large = count(b => hit(b.large)), any = count(b => hit(b.small) || hit(b.large));
  const cost = { small: mean(b => b.small.cost), large: mean(b => b.large.cost) };
  const headline = once && n === 1 ? (small === large ? `${S} and ${L} both ${small ? 'named' : 'missed'} this bug in a review` : `${small ? S : L} named this bug in a review, ${small ? L : S} missed it`) : once ? `${S} named ${small} of these ${many(n)} in a review, ${L} named ${large}` : `${S} named the bug in ${Math.round(share('small') * 100)}% of its reviews, ${L} in ${Math.round(share('large') * 100)}%`;
  return { headline, advice: `One review cost ${usd(cost.small)} with ${S} and ${usd(cost.large)} with ${L}. ${n === 1 ? '' : any === n ? `Together they named all ${n}. ` : `Together they named ${any} of ${n}. `}${n === 1 ? 'This bug was' : 'These bugs were'} in the project for ${span(both.map(b => b.days))}.`, cost };
}
const span = d => { const s = [...d].sort((a, b) => a - b), a = s[0], b = s.at(-1); return !b ? 'less than a day' : a === b ? `${a} ${a === 1 ? 'day' : 'days'}` : `${a} to ${b} days`; };
