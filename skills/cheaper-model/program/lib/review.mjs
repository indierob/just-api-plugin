// `just-api review`: Claude reads the change of a branch or a pull request, in a copy of the project, and lists the mistakes it sees.
// The model only reads. No code of the project runs. `just-api bugs` uses the same reviewer to test it on past bugs.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inside, isSource, isTest, literal, nice, quiet, run } from './commits.mjs';

// Files that a reviewer would not read line by line.
export const SKIP = ['*.lock', '*lock.json', '*lock.yaml', '*.min.js', '*.min.css', '*.map', '*.snap', '*.svg'].map(f => `:(exclude)${f}`);

export const REQUEST = `Find mistakes in the change: code that behaves wrongly, crashes, breaks something that worked before, or gets slow in a way users notice. Take every changed function in turn. Read what calls it and what it calls, and think through empty, missing, unusual and hostile input, and every platform and version the project supports. Report every real problem, not only the worst one. Leave out style, names, missing tests and missing documentation. Report only what you are sure is a real problem.`;
export const message = c => c.subject + (c.body ? '\n\n' + c.body : '');
export const reviewText = (request, c, diff) => `Review this pull request. The project is in the current folder, with the change already applied.

${request.trim()}

Answer with JSON only, the most serious problem first, and an empty list when you find nothing:
{"findings": [{"file": "path", "line": 12, "problem": "one or two sentences: what goes wrong, and when"}]}

The message of the change:
${message(c)}

The change:
${diff}`;

// The last JSON object in an answer that has the given key.
export function answer(text, key) {
  const s = String(text || '');
  for (const m of [...s.matchAll(new RegExp(`\\{\\s*"${key}"`, 'g'))].reverse()) {
    for (let end = s.lastIndexOf('}'); end > m.index; end = s.lastIndexOf('}', end - 1)) try { return JSON.parse(s.slice(m.index, end + 1)); } catch {}
  }
  return null;
}

// What Claude Code gets from our environment: no token of GitHub, and no empty variable, because an empty key counts as a wrong one.
const CLEAN = () => Object.fromEntries(Object.entries(process.env).filter(([k, v]) => !/^(GITHUB_TOKEN|GH_TOKEN)$/.test(k) && !(v === '' && /^(ANTHROPIC|CLAUDE)_/.test(k))));

// The project as it was right after the change, without its history.
// It returns the remarks, or an error, and what the review cost.
export function makeReviewer({ git, root, room, choose, budget }) {
  const rules = { permissions: { deny: [inside('Read', root)] } };
  let made = 0;
  return async function ({ sha, model, request, diff, ...c }) {
    const dir = join(room, String(++made)), index = dir + '.index', env = { ...process.env, GIT_INDEX_FILE: index };
    mkdirSync(dir);
    try {
      const t = await git(['read-tree', sha], { env }), w = t.code ? t : await git(['checkout-index', '-a', '--prefix=' + dir + '/'], { env });
      if (w.code) return { error: 'git could not write the copy: ' + w.err.slice(0, 200), cost: 0 };
      const memory = ['CLAUDE.md', '.claude/CLAUDE.md'].map(f => join(dir, f)).find(existsSync), start = Date.now();
      const a = await new Promise(done => {
        const s = spawn('claude', ['-p', ...choose(model), '--tools', 'Read', 'Grep', 'Glob', '--allowedTools', inside('Read', dir), '--setting-sources', '', '--strict-mcp-config', '--settings', JSON.stringify(rules), '--permission-mode', 'dontAsk', '--no-session-persistence', ...(budget ? ['--max-budget-usd', String(budget)] : []), '--output-format', 'json', ...(memory ? ['--append-system-prompt', readFileSync(memory, 'utf8').slice(0, 60000)] : [])], { cwd: dir, env: CLEAN(), stdio: ['pipe', 'pipe', 'pipe'] });
        let out = '', err = '', late = false;
        const timer = setTimeout(() => { late = true; s.kill(); }, 900000);
        s.stdout.on('data', d => { out += d; }); s.stderr.on('data', d => { err += d; }); s.stdin.on('error', () => {});
        s.on('error', e => { clearTimeout(timer); done({ is_error: true, result: e.code === 'ENOENT' ? 'Claude Code is not installed. See https://code.claude.com/docs' : e.message }); });
        s.on('close', () => { clearTimeout(timer); try { done(JSON.parse(out)); } catch { done({ is_error: true, result: late ? 'No answer in time.' : (err || out).slice(0, 400) }); } });
        s.stdin.end(reviewText(request, c, diff));
      });
      const r = { cost: a.total_cost_usd || 0, seconds: Math.round((Date.now() - start) / 1000) }, f = answer(a.result, 'findings')?.findings;
      if (a.is_error || !Array.isArray(f)) return { ...r, error: a.is_error ? String(a.result).slice(0, 300) : 'No list of findings in the answer.' };
      return { ...r, findings: f.filter(x => x?.problem).map(x => ({ file: String(x.file ?? ''), line: x.line ?? null, problem: String(x.problem) })) };
    } finally { rmSync(dir, { recursive: true, force: true }); rmSync(index, { force: true }); }
  }
}

// ---------- just-api review ----------

const MOST = 200000, MARK = '<!-- just-api-review -->', PAGE = 'https://just-api.ai/claude-code-review-haiku-5-5';
const KEYS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'];
const count = n => (n ? `${n} ${n === 1 ? 'remark' : 'remarks'}` : 'No remarks');
const named = m => nice(m).replace(':', ' with effort '), usd = c => '$' + c.toFixed(c < 0.1 ? 3 : 2);

// Leaves the largest files out until the change fits. Haiku 5.5 costs five times as much over 100,000 tokens.
export function fit(diff, most = MOST) {
  const parts = diff.split(/^(?=diff --git )/m), left = [];
  let size = diff.length;
  for (const p of [...parts].sort((a, b) => b.length - a.length)) {
    if (size <= most) break;
    size -= p.length; left.push(p);
  }
  const name = p => p.match(/^\+\+\+ b\/(.*)$/m)?.[1] ?? p.match(/^--- a\/(.*)$/m)?.[1] ?? p.split('\n')[0].replace(/^diff --git a\/.* b\//, '');
  return { diff: parts.filter(p => !left.includes(p)).join(''), left: left.map(name) };
}

// A remark is text of a model about somebody's code. It must not notify people, load pictures or bring HTML into the page.
export const tidy = s => String(s).replace(/\s+/g, ' ').trim().replace(/@(?=\w)/g, '@\u200b').split(/(`[^`]*`)/).map((x, i) => (i % 2 ? x : x.replace(/</g, '&lt;').replace(/!\[/g, '!\\['))).join('');

export function comment({ findings, left, model, cost, sha, repo, server = 'https://github.com' }) {
  const link = f => { const at = f.file.replaceAll('`', '') + (f.line ? ':' + f.line : ''); return `[\`${at}\`](${server}/${repo}/blob/${sha}/${f.file.split('/').map(encodeURIComponent).join('/')}${f.line ? '#L' + parseInt(f.line) : ''})`; };
  return `${MARK}
**${count(findings.length)}** on ${sha} by ${named(model)}, for ${usd(cost)}.${findings.length ? ' Read each one before you act on it: in our test one in five was wrong, and on harmless changes more.' : ' That is no proof that nothing is wrong.'}
${findings.map((f, i) => `\n${i + 1}. ${f.file ? link(f) + ' ' : ''}${tidy(f.problem)}`).join('')}${left.length ? `\n\nToo large to be read: ${left.slice(0, 10).map(f => '`' + f.replaceAll('`', '') + '`').join(', ')}${left.length > 10 ? ` and ${left.length - 10} more` : ''}.` : ''}

<sub>One comment, renewed with every push. [What this review finds and what it misses](${PAGE}) · [Just API](https://just-api.ai)</sub>`;
}

// The change of a pull request on GitHub.
async function pullRequest(git) {
  const event = process.env.GITHUB_EVENT_PATH && JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')), pr = event?.pull_request;
  if (!pr) return { skip: 'There is no pull request here. Start this workflow with "on: pull_request".' };
  if (!KEYS.some(k => process.env[k])) {
    if (pr.head.repo?.full_name !== pr.base.repo.full_name) return { skip: 'GitHub gives no secrets to a pull request from a fork, so there is no key for Claude. Not reviewed.' };
    if (process.env.GITHUB_ACTOR === 'dependabot[bot]') return { skip: 'GitHub gives Dependabot none of the secrets of Actions, so there is no key for Claude. Not reviewed.' };
    return { wrong: 'There is no key for Claude. Save it as a secret of the repository, and pass it on in the workflow:\n  env:\n    ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}' };
  }
  // GitHub runs this event on the merge of the branch into its base. Its first parent is the base, its second the branch, whatever the workflow checked out.
  const merge = process.env.GITHUB_SHA, second = async () => (await git(['rev-parse', '-q', '--verify', merge + '^2'])).out.trim() === pr.head.sha;
  if (!await second()) await git(['fetch', '-q', '--no-tags', '--depth=2', 'origin', merge]);
  if (!await second()) return { wrong: 'The merge of this pull request cannot be found. Start the workflow with "on: pull_request", and let actions/checkout run before this step.' };
  return { base: merge + '^1', sha: merge, subject: pr.title, body: (pr.body || '').replace(/<!--[\s\S]*?-->/g, '').trim().slice(0, 3000), number: pr.number, head: pr.head.sha.slice(0, 8), repo: pr.base.repo.full_name };
}

// New files that git does not know may be notes, logs or passwords. These kinds, and code, belong to the change.
const MORE = /\.(ya?ml|json|toml|html|css|scss|sql|graphql|proto|vue|svelte|md|mdx)$/i;

// Everything in which this folder differs from the main branch, also what is not committed yet.
async function branch(git, name, room) {
  const known = async r => (await git(['rev-parse', '-q', '--verify', r + '^{commit}'])).code === 0;
  let base = name;
  if (base && !await known(base)) return { wrong: `git does not know "${base}".` };
  for (const r of ['origin/HEAD', 'origin/main', 'main', 'origin/master', 'master']) if (!base && await known(r)) base = r;
  if (!base) return { wrong: 'Which branch does this change go into? Name it with --base, for example --base develop.' };
  const from = (await git(['merge-base', base, 'HEAD'])).out.trim();
  if (!from) return { wrong: `This branch and ${base} have no commit in common.` };
  // A commit that belongs to no branch. It changes neither your files nor your list of stashes.
  const open = (await git(['stash', 'create'])).out.trim(), text = (await git(['log', '--reverse', '--format=%B', from + '..HEAD'])).out.trim();
  const files = (await git(['ls-files', '--others', '--exclude-standard'])).out.trim().split('\n').filter(Boolean), code = files.filter(f => isSource(f) || isTest(f) || MORE.test(f));
  let sha = open || 'HEAD';
  // New code that nobody has added to git yet belongs to the change. It goes into an index of our own, so yours stays as it is.
  if (code.length) {
    const index = join(room, 'new.index'), env = { ...process.env, GIT_INDEX_FILE: index };
    await git(['read-tree', sha], { env });
    if ((await git(['add', '--', ...code.map(literal)], { env })).code === 0) sha = (await git(['write-tree'], { env })).out.trim() || sha;
  }
  return { base: from, name: base, sha, subject: text.slice(0, 6000) || 'Not committed yet, so there is no message.', body: '', open: Boolean(open || code.length), extra: files.filter(f => !code.includes(f)) };
}

async function post(repo, number, body) {
  const api = process.env.GITHUB_API_URL || 'https://api.github.com', headers = { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'just-api', 'content-type': 'application/json' };
  const call = async (path, options) => { const r = await fetch(api + path, { headers, ...options }); if (!r.ok) throw new Error(`GitHub answered ${r.status}: ${(await r.text()).slice(0, 200)}${[403, 404].includes(r.status) ? '\nThe job needs this to write the comment:\n  permissions:\n    contents: read\n    pull-requests: write' : ''}`); return r.json(); };
  let old;
  for (let page = 1; !old; page++) {
    const list = await call(`/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`);
    old = list.find(c => c.user?.type === 'Bot' && c.body?.startsWith(MARK));
    if (list.length < 100) break;
  }
  return call(old ? `/repos/${repo}/issues/comments/${old.id}` : `/repos/${repo}/issues/${number}/comments`, { method: old ? 'PATCH' : 'POST', body: JSON.stringify({ body }) });
}

export async function review({ choose, fail, flag, argv }) {
  let root = process.cwd();
  const git = (args, opts) => run('git', [...quiet, ...args], { cwd: root, ...opts }), top = await git(['rev-parse', '--show-toplevel']);
  if (top.code) fail('Start this inside a git repository.' + (/dubious ownership/.test(top.err) ? ' git says: ' + top.err.trim().slice(0, 300) : ''));
  root = top.out.trim();
  const model = flag('model', 'haiku:high'), own = flag('request'), json = argv.includes('--json'), github = argv.includes('--github'), budget = Number(flag('max-cost', 0.5));
  if (own && !existsSync(own)) fail(`There is no file ${own}.`);
  if (!(budget > 0)) fail('--max-cost must be a number above 0.');
  const room = realpathSync(mkdtempSync(join(tmpdir(), 'just-api-review-')));
  process.on('exit', () => rmSync(room, { recursive: true, force: true }));
  process.on('SIGINT', () => process.exit(130)); process.on('SIGTERM', () => process.exit(143));
  const c = github ? await pullRequest(git) : await branch(git, flag('base'), room);
  if (c.wrong) fail(c.wrong);
  if (c.skip) { console.log(`::notice title=Just API review::${c.skip}`); return; }
  const d = await git(['diff', '--no-ext-diff', c.base, c.sha, '--', '.', ...SKIP]);
  if (d.code) fail('git could not compare the two versions: ' + d.err.slice(0, 300));
  if (!d.out.trim()) {
    if (json) console.log(JSON.stringify({ findings: [], cost: 0 }));
    else console.log(github ? 'Nothing to review in this pull request.' : `Nothing to review: there is no difference to ${c.name}.${c.extra.length ? ` git does not know these files yet: ${c.extra.slice(0, 5).join(', ')}.` : ''} To review the last commit: just-api review --base HEAD~1`);
    return;
  }
  const { diff, left } = fit(d.out);
  if (!diff) fail(`Every file of this change is too large for one review (${MOST.toLocaleString('en')} characters).`);
  if (!json) {
    console.log(`${named(model)} reads ${github ? `pull request ${c.number}` : `the difference to ${c.name}${c.open ? ', with your uncommitted changes' : ''}`}. That takes a minute or two.`);
    if (left.length) console.log(`Too large to be read: ${left.join(', ')}`);
    if (c.extra?.length) console.log(`Not in the review, because git does not know ${c.extra.length === 1 ? 'it' : 'them'} yet: ${c.extra.slice(0, 5).join(', ')}${c.extra.length > 5 ? ` and ${c.extra.length - 5} more` : ''}`);
  }
  const r = await makeReviewer({ git, root, room, choose, budget })({ sha: c.sha, subject: c.subject, body: c.body, diff, model, request: own ? readFileSync(own, 'utf8') : REQUEST });
  if (r.error) fail(`Claude did not finish the review: ${r.error}${r.cost ? `\nClaude usage: ${usd(r.cost)}` : ''}`);
  if (json) { console.log(JSON.stringify({ ...r, model, left_out: left, not_in_git: c.extra }, null, 1)); return; }
  console.log(`\n${count(r.findings.length)}${r.findings.length > 1 ? ', the most serious first' : ''}\n`);
  r.findings.forEach((f, i) => console.log(`${i + 1}. ${f.file}${f.line ? ':' + f.line : ''}\n   ${f.problem}\n`));
  console.log(`${r.findings.length ? 'Read each one before you act on it: in our test one in five was wrong, and on harmless changes more.' : 'That is no proof that nothing is wrong.'} What this review finds and what it misses: ${PAGE}\nClaude usage: ${usd(r.cost)}`);
  if (!github) return;
  // Shows each remark next to its line, in the tab with the changed files.
  const esc = (s, all) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A').replace(all ? /:/g : /$^/g, '%3A').replace(all ? /,/g : /$^/g, '%2C');
  for (const f of r.findings) if (f.file) console.log(`::warning title=Just API review,file=${esc(f.file, true)}${parseInt(f.line) ? ',line=' + parseInt(f.line) : ''}::${esc(f.problem)}`);
  const text = comment({ ...r, left, model, sha: c.head, repo: c.repo, server: process.env.GITHUB_SERVER_URL });
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
  if (!process.env.GITHUB_TOKEN) fail('There is no GITHUB_TOKEN, so the comment was not written.');
  try { console.log('Comment: ' + (await post(c.repo, c.number, text)).html_url); } catch (e) { fail(e.message); }
}
