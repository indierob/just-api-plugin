// `just-api commits`: lets both models make past commits of a repository again and judges them with the tests of that commit.
import { execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, sep } from 'node:path';
import { commitsHtml } from './report.mjs';

const CODE = /\.(m?[jt]sx?|c[jt]s|py|pyx|rb|go|rs|java|kt|kts|scala|cs|fs|php|swift|c|cc|cpp|h|hpp|exs?|clj|dart|lua|vue|svelte)$/i;
const TEST = /(^|\/)(tests?|specs?|__tests__|__snapshots__|fixtures)\/|(^|\/)(test_[^/]*|conftest\.py)$|[._-](test|spec|tests)\.[^/.]+$|[a-z0-9](Test|Tests|Spec)\.(java|kts?|scala|groovy|cs|fs|php|swift|dart|cc|cpp)$/;
// Files that decide how the tests run. A run never gets better by changing them.
const SETUP = /(^|\/)((jest|vitest|vite|babel|webpack|rollup|tsup|playwright|cypress|karma|ava|eslint|postcss|tailwind|next|nuxt|svelte|astro|metro)\.config\.[^/]+|vitest\.workspace\.[^/]+|\.[^/]*rc(\.[^/]+)?|setup\.(py|cfg)|noxfile\.py|build\.rs)$/;
// Git reads [id].js as a pattern unless it is told not to.
export const literal = f => ':(literal)' + f;
export const isTest = f => TEST.test(f);
export const isSource = f => CODE.test(f) && !TEST.test(f) && !SETUP.test(f);

export const run = (cmd, args, opts = {}) => new Promise(done => execFile(cmd, args, { maxBuffer: 1 << 28, ...opts }, (e, out, err) => done({ code: e ? e.code ?? 1 : 0, out, err: String(err) })));
export const quiet = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=just-api', '-c', 'user.email=just-api@localhost', '-c', 'core.quotePath=false', '-c', 'core.autocrlf=false'];

// Reads `git log --numstat` in the format of LOG and keeps commits that changed code and its tests, and not too much.
// The separator is a zero byte: git keeps it out of messages, and every other character can be in one.
export const LOG = '%x00%H%x00%s%x00%b%x00';
export const entries = log => { const parts = log.split('\0').slice(1); return Array.from({ length: Math.floor(parts.length / 4) }, (_, i) => parts.slice(4 * i, 4 * i + 4)); };
export function pick(log, { most = 200, files = 8 } = {}) {
  return entries(log).map(([sha, subject, body, stat]) => {
    const changed = stat.trim().split('\n').filter(Boolean).map(l => l.split('\t')).map(([a, d, f]) => ({ file: f, lines: (Number(a) || 0) + (Number(d) || 0), binary: a === '-' }));
    const source = changed.filter(c => isSource(c.file)), tests = changed.filter(c => isTest(c.file));
    // Lines such as "Co-authored-by: …" say nothing about the change.
    const text = body.replace(/^[A-Z][A-Za-z-]+-by: .*$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    return { sha, subject, body: text.slice(0, 3000), source: source.map(c => c.file), tests: tests.map(c => c.file), lines: source.reduce((s, c) => s + c.lines, 0) };
  }).filter(c => c.source.length && c.tests.length && c.source.length <= files && c.lines >= 1 && c.lines <= most);
}

export function detect(dir) {
  const has = f => existsSync(join(dir, f));
  if (has('package.json')) { let s; try { s = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8').replace(/^\uFEFF/, '')).scripts?.test; } catch {} if (s && !/no test specified/.test(s)) return has('pnpm-lock.yaml') ? 'pnpm test' : has('yarn.lock') ? 'yarn test' : has('bun.lock') || has('bun.lockb') ? 'bun run test' : 'npm test'; }
  if (['pyproject.toml', 'setup.py', 'setup.cfg', 'pytest.ini', 'tox.ini'].some(has)) return 'python3 -m pytest -q';
  if (has('go.mod')) return 'go test ./...';
  if (has('Cargo.toml')) return 'cargo test';
  return null;
}

// Folders with installed packages. They are linked into every copy, because installing them again for each run takes minutes.
function installed(root, depth = 4, at = '') {
  const found = [];
  let entries = [];
  try { entries = readdirSync(join(root, at), { withFileTypes: true }); } catch {} // a folder that belongs to somebody else, such as a database of Docker
  for (const e of entries) {
    if (!e.isDirectory() || e.name === '.git') continue;
    const p = at ? at + '/' + e.name : e.name;
    if (['node_modules', '.venv', 'venv'].includes(e.name)) found.push(p);
    else if (depth > 1 && !e.name.startsWith('.')) found.push(...installed(root, depth - 1, p));
  }
  return found;
}

export async function commits({ VERSION, FREE, choose, fail, flag, licensed, needs }) {
  const cwd = process.cwd(), git = (args, opts) => run('git', [...quiet, ...args], { cwd, ...opts });
  const top = await git(['rev-parse', '--show-toplevel']);
  if (top.code) fail('Start this inside a git repository.');
  const root = top.out.trim(), prefix = (await git(['rev-parse', '--show-prefix'])).out.trim();
  const test = flag('test') || detect(cwd);
  if (!test) fail('I do not know how your tests run. Say it with --test "<command>".');
  const want = Number(flag('count', 10)), runs = Number(flag('runs', 1)), parallel = Number(flag('parallel', 4)), cap = Number(flag('max-cost', 5)), limit = Number(flag('timeout', 300)) * 1000;
  if (![want, runs, parallel].every(n => Number.isInteger(n) && n > 0) || !(cap > 0) || !(limit > 0)) fail('--count, --runs and --parallel must be whole numbers from 1, --max-cost and --timeout numbers above 0.');
  const models = { large: flag('large', 'sonnet'), small: flag('small', 'haiku') };
  if (models.large === models.small) fail('Name two different models with --large and --small.');
  const log = await git(['log', '--no-merges', '--min-parents=1', '--no-renames', '--numstat', '--format=' + LOG, '-n', flag('look-back', '500'), ...(flag('from') ? [flag('from')] : []), '--', '.']);
  const all = pick(log.out, { most: Number(flag('max-lines', 200)) });
  if (!all.length) fail('None of the last commits changed code and its tests together, so there is nothing to judge with. Look further back with --look-back 2000.');

  let count = want, free = false;
  if (count > FREE) { const l = await licensed(); if (l.why) console.log(l.why); if (!l.ok) { count = FREE; free = true; console.log(`Testing ${FREE} commits. More ${needs(l)}\n`); } }

  const room = realpathSync(mkdtempSync(join(tmpdir(), 'just-api-commits-'))), links = installed(root), python = /pytest|python|tox|nox/.test(test);
  process.on('exit', () => rmSync(room, { recursive: true, force: true }));
  process.on('SIGINT', () => process.exit(130));
  const envOf = dir => { const bins = links.filter(l => /venv$/.test(l)).map(l => join(dir, l, 'bin')); return { ...process.env, PATH: [...bins, process.env.PATH].join(delimiter), ...(python && { PYTHONPATH: ['src', '.', process.env.PYTHONPATH].filter(Boolean).join(delimiter), PYTHONDONTWRITEBYTECODE: '1' }) }; };

  // The project as it was at a commit, without its history: the answer must not be one `git log` away.
  let made = 0;
  async function copy(c, before) {
    const dir = join(room, String(++made), 'project'), index = join(room, made + '.index'), env = { ...process.env, GIT_INDEX_FILE: index };
    mkdirSync(dir, { recursive: true });
    const t = await git(['read-tree', c.sha], { cwd: root, env }), r = t.code ? t : await git(['checkout-index', '-a', '--prefix=' + dir + '/'], { cwd: root, env });
    rmSync(index, { force: true });
    if (r.code) throw new Error('git could not write the copy: ' + r.err.slice(0, 200));
    if (before) for (const f of c.source) {
      const old = await git(['show', `${c.sha}^:${f}`], { cwd: root, encoding: 'buffer' });
      if (old.code) rmSync(join(dir, f), { force: true }); else { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), old.out); }
    }
    for (const l of links) if (existsSync(dirname(join(dir, l))) && !existsSync(join(dir, l))) symlinkSync(join(root, l), join(dir, l));
    const here = args => run('git', [...quiet, ...args], { cwd: dir });
    await here(['init', '-q']);
    writeFileSync(join(dir, '.git/info/exclude'), links.map(l => '/' + l).join('\n') + '\n');
    await here(['add', '-A']); await here(['commit', '-qm', 'start']);
    return { dir, at: join(dir, prefix), here, env: envOf(dir), gone: () => rmSync(dirname(dir), { recursive: true, force: true }) };
  }
  const command = c => test.replaceAll('{files}', c.tests.map(f => (f.startsWith(prefix) ? f.slice(prefix.length) : f)).map(f => `'${f}'`).join(' '));
  const tests = (c, p) => new Promise(done => {
    const s = spawn(command(c), { cwd: p.at, env: { ...p.env, CI: '1' }, shell: true, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', late = false;
    const timer = setTimeout(() => { late = true; try { process.kill(-s.pid, 'SIGKILL'); } catch {} }, limit);
    for (const o of [s.stdout, s.stderr]) o.on('data', d => { out = (out + d).slice(-20000); });
    s.on('error', e => { clearTimeout(timer); done({ ok: false, out: e.message }); });
    s.on('close', code => { clearTimeout(timer); done({ ok: code === 0, late, out }); });
  });

  // A commit counts only when its tests pass with its code and fail without it.
  console.log(`Looking for commits whose tests can judge them. They run with: ${test}`);
  const found = [], skipped = [];
  for (const c of all) {
    if (found.length === count || skipped.length >= Number(flag('skip', 30))) break;
    const what = `${c.sha.slice(0, 8)} ${c.subject.slice(0, 70)}`, skip = why => { skipped.push({ sha: c.sha, subject: c.subject, why }); console.log(`  skip  ${what}\n        ${why}`); };
    const base = await copy(c, true), b = await tests(c, base); base.gone();
    if (b.ok) { skip('The tests also pass without its code.'); continue; }
    const full = await copy(c, false), f = await tests(c, full); full.gone();
    if (!f.ok) { skip(f.late ? `The tests took longer than ${limit / 1000} seconds.` : 'The tests fail here even with its code.' + (skipped.some(s => s.why.startsWith('The tests fail')) ? '' : ' The end of the output:\n        ' + f.out.trim().split('\n').slice(-4).join('\n        '))); continue; }
    found.push(c); console.log(`  take  ${what}`);
  }
  if (!found.length) fail('\nNo commit can be judged. Check that your tests pass in a fresh copy, or name another command with --test.');

  if (process.argv.includes('--list')) { console.log(`\n${many(found.length)} can be judged. No model was called.`); return; }

  const sandbox = process.platform === 'darwin' || (process.platform === 'linux' && ['bwrap', 'socat'].every(x => spawnSync('which', [x]).status === 0));
  if (!sandbox) console.log(`\nClaude Code has no sandbox here, so the models may only run the tests and read their copy.${process.platform === 'linux' ? ' With bubblewrap and socat installed they can work freely in their copy.' : ''}`);
  const rules = {
    permissions: { deny: [inside('Read', root), inside('Edit', root)] },
    ...(sandbox && { sandbox: { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, failIfUnavailable: true, filesystem: { denyRead: [root], allowRead: links.map(l => join(root, l)) }, network: { allowLocalBinding: true } } }),
  };
  // Commands such as cat could read the original project, where the answer is. The tools for reading are limited to the copy.
  const readers = ['git diff', 'git status'];

  function ask(c, p, model) {
    const memory = ['CLAUDE.md', '.claude/CLAUDE.md'].map(f => join(p.dir, f)).find(existsSync);
    const request = `The tests of this project describe a change that the code does not have yet.\n\nThe change:\n${c.subject}${c.body ? '\n\n' + c.body : ''}\n\nThe tests that belong to it: ${c.tests.join(', ')}\n\nMake the change in the code. Do not change the tests. When you are done, all tests must pass. They run with: ${command(c)}`;
    const args = ['-p', ...choose(model), '--setting-sources', '', '--strict-mcp-config', '--settings', JSON.stringify(rules), '--permission-mode', 'dontAsk', '--no-session-persistence', '--output-format', 'json',
      ...(memory ? ['--append-system-prompt', readFileSync(memory, 'utf8').slice(0, 60000)] : []),
      '--allowedTools', inside('Read', p.dir), inside('Edit', p.dir), ...(sandbox ? ['Bash'] : [`Bash(${command(c)})`, `Bash(${command(c)} *)`, ...readers.map(x => `Bash(${x})`)])];
    return new Promise(done => {
      const s = spawn('claude', args, { cwd: p.at, env: p.env, stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '', err = '', late = false;
      const timer = setTimeout(() => { late = true; s.kill(); }, Math.max(limit * 3, 900000));
      s.stdout.on('data', d => { out += d; }); s.stderr.on('data', d => { err += d; }); s.stdin.on('error', () => {});
      s.on('error', e => { clearTimeout(timer); done({ is_error: true, result: e.code === 'ENOENT' ? 'Claude Code is not installed. See https://code.claude.com/docs' : e.message }); });
      s.on('close', () => { clearTimeout(timer); try { done(JSON.parse(out)); } catch { done({ is_error: true, result: late ? 'No answer in time.' : (err || out).slice(0, 400) }); } });
      s.stdin.end(request);
    });
  }

  async function one(c, model) {
    let p;
    try { p = await copy(c, true); } catch (e) { return { sha: c.sha, model, cost: 0, error: e.message }; }
    const start = Date.now();
    try {
      const a = await ask(c, p, model), seconds = Math.round((Date.now() - start) / 1000);
      const r = { sha: c.sha, model, cost: a.total_cost_usd || 0, seconds, turns: a.num_turns || 0, said: String(a.result || '').slice(-1500), refused: (a.permission_denials || []).length };
      if (a.is_error) return { ...r, error: String(a.result).slice(0, 400) };
      await p.here(['add', '-AN']);
      const changed = (await p.here(['diff', '--name-only'])).out.trim().split('\n').filter(Boolean);
      // Only code counts. Tests and settings go back to what they were in your commit.
      const back = [];
      for (const f of changed.filter(f => !isSource(f))) {
        const fresh = (await p.here(['cat-file', '-e', 'HEAD:' + f])).code;
        if (!fresh) await p.here(['checkout', 'HEAD', '--', literal(f)]); else if (isTest(f) || SETUP.test(f)) rmSync(join(p.dir, f), { force: true }); else continue;
        back.push(f);
      }
      const diff = (await p.here(['diff'])).out, t = await tests(c, p);
      return { ...r, right: t.ok, restored: back, diff: diff.slice(0, 40000), ...(!t.ok && { tests: t.late ? 'The tests did not end in time.' : t.out.trim().split('\n').slice(-25).join('\n') }) };
    } finally { p.gone(); }
  }

  const jobs = found.flatMap(c => Array.from({ length: runs }, () => [models.small, models.large].map(m => [c, m])).flat()), total = jobs.length, results = [];
  let spent = 0, stopped = false;
  console.log(`\n${many(found.length)}, ${runs} ${runs === 1 ? 'run' : 'runs'} each on ${models.small} and ${models.large}. Stops starting new runs at $${cap} of Claude usage.`);
  await Promise.all(Array.from({ length: Math.min(parallel, total) }, async () => {
    while (jobs.length) {
      if (spent >= cap) { stopped = true; return; }
      const [c, m] = jobs.shift(), r = await one(c, m);
      spent += r.cost; results.push(r);
      console.log(`${String(results.length).padStart(3)}/${total}  ${m.padEnd(8)} ${r.error ? 'ERROR ' + r.error.slice(0, 120) : r.right ? 'tests pass' : 'TESTS FAIL'}  ${c.sha.slice(0, 8)} ${c.subject.slice(0, 60)}  $${r.cost.toFixed(3)}`);
    }
  }));
  if (results.every(r => r.error)) fail(`\nEvery run failed. First error: ${results[0].error}`);

  const own = async c => (await git(['diff', `${c.sha}^`, c.sha, '--', ...c.source.map(literal)], { cwd: root })).out.slice(0, 40000);
  const report = { made_with: `Just API ${VERSION}`, date: new Date().toISOString(), project: root.split(sep).at(-1), command: test, models, names: { small: nice(models.small), large: nice(models.large) }, runs_per_commit: runs, spent_usd: Math.round(spent * 1e4) / 1e4, stopped, skipped, ...(free && { more: all.length - found.length - skipped.length }), commits: [] };
  for (const c of found) {
    const side = m => { const mine = results.filter(r => r.sha === c.sha && r.model === m), ok = mine.filter(r => !r.error); return { runs: ok.length, right: ok.filter(r => r.right).length, errors: mine.length - ok.length, cost: ok.length ? ok.reduce((s, r) => s + r.cost, 0) / ok.length : null, seconds: ok.length ? Math.round(ok.reduce((s, r) => s + r.seconds, 0) / ok.length) : null }; };
    report.commits.push({ ...c, small: side(models.small), large: side(models.large), yours: await own(c), sample: results.find(r => r.sha === c.sha && r.model === models.small && r.right === false) || results.find(r => r.sha === c.sha && r.model === models.small) || null });
  }
  Object.assign(report, sums(report));
  writeFileSync(join(cwd, 'just-api-commits.json'), JSON.stringify(report, null, 1));
  writeFileSync(join(cwd, 'just-api-commits.html'), commitsHtml(report));
  console.log('');
  for (const c of report.commits) console.log(`${models.small} ${c.small.right}/${c.small.runs}  ${models.large} ${c.large.right}/${c.large.runs}  ${c.sha.slice(0, 8)} ${c.subject.slice(0, 80)}`);
  console.log(`\n${report.headline}\n${report.advice}${stopped ? `\nStopped at $${spent.toFixed(2)}, before all runs were done. Raise --max-cost to finish.` : ''}${report.more > 0 ? `\n\n${more(report.more)}` : ''}\n\nReport: ${join(cwd, 'just-api-commits.html')}\nClaude usage: $${spent.toFixed(2)}`);
}

export const more = n => `${n} more of your last commits changed code and tests together. The free version tests 2 per run. A license covers all of them, for every repository of your company: $99 once, https://just-api.ai/runner. The command just-api trial takes the limit away for 14 days, free`;
// A permission rule of Claude Code for one folder and all below it. Rules for Edit also cover Write, rules for Read also Grep and Glob.
export const inside = (tool, dir) => `${tool}(/${dir.split(sep).join('/')}/**)`;
const many = n => `${n} ${n === 1 ? 'commit' : 'commits'}`;
// "haiku" reads better as "Haiku". Full model IDs stay as they are.
export const nice = m => m.replace(/^(haiku|sonnet|opus|fable)\b/, x => x[0].toUpperCase() + x.slice(1));

// What the numbers mean for the next commit: the small model first, and the large one when the tests still fail.
export function sums(r) {
  const S = nice(r.models.small), L = nice(r.models.large), both = r.commits.filter(c => c.small.runs && c.large.runs), n = both.length, usd = x => '$' + x.toFixed(x < 1 ? 3 : 2);
  const share = s => (s.runs ? s.right / s.runs : 0), add = f => both.reduce((s, c) => s + f(c), 0);
  const small = add(c => c.small.cost), large = add(c => c.large.cost), first = add(c => c.small.cost + (1 - share(c.small)) * c.large.cost);
  // A run that ended with an error did not pass.
  const all = s => s.right === s.runs && !s.errors, always = both.filter(c => all(c.small)).length, alwaysLarge = both.filter(c => all(c.large)).length;
  const reached = add(c => 1 - (1 - share(c.small)) * (1 - share(c.large)));
  const cost = { small, large, first }, saving = large ? Math.round((1 - first / large) * 100) : 0;
  if (!n) return { headline: 'No commit has a result from both models.', advice: '', cost, saving: 0 };
  const headline = `${S} made ${always} of ${n === 1 ? '1 commit' : `these ${n} commits`} so that all your tests pass${r.runs_per_commit > 1 ? ` in every one of ${r.runs_per_commit} runs` : ''}. ${L} made ${alwaysLarge}.`;
  const every = n === 1 ? 'It cost' : `All ${n} cost`;
  const advice = saving > 0 ? `${every} ${usd(small)} with ${S} and ${usd(large)} with ${L}. With ${S} first, and ${L} only where the tests still fail, that is ${usd(first)}: ${saving}% less than ${L} alone, and ${Math.round(reached * 10) / 10} of ${n} end with passing tests.` : `${every} ${usd(small)} with ${S} and ${usd(large)} with ${L}. Trying ${S} first does not save money on this project.`;
  return { headline, advice, cost, saving };
}
