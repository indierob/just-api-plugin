// Looks in an agent's instructions and tool list for the gaps at which Claude Haiku 5.5 failed in our tests.
// It compares words and runs no model. The same file runs in the browser on /haiku-5-5-prompt-check and in the MCP server.
import { checkTools } from './check.js';
import { promptExample } from './json-answer.js';

const SITE = 'https://just-api.ai';
const TIME = /\b(minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|noon|midnight)\b/i;
const UPTO = /\bup to\b((?:(?!\bup to\b)[^.;!?\n]){1,60}?)\b(before|prior to|ahead of|in advance)\b/gi;
const SEARCH = /\b(search(es|ing)?|find (the|a|an) (right|matching) \w+|catalog(ue)?|knowledge ?base)\b/i;
const WORDS = /^(q|query|search\w*|keywords?|text|terms?|name|title|\w*_?(query|name|text))$/i;
const EMPTY = /\b(finds?|found|returns?|returned|comes? back|came back|gives?|gets?) (you )?(nothing|empty|no \w+)\b|\bempty (search|result|answer|response|list)|\bno (search )?(results?|matches|hits)\b|\b(other|different) (words|terms|spelling)|\bsynonyms?\b/i;
const NOTES = /\b(memories|(your|its|long-term|saved|stored) memory|memory (tool|file|store|entr(y|ies))|(notes?|facts?|summar(y|ies)) (from|of) (\w+ )?(earlier|previous|past|former|last)|(earlier|previous|past|former) (sessions?|conversations?|chats?)|remembered)\b/i;
const FRESH = /out[- ]of[- ]date|outdated|\bstale\b|no longer (true|right|valid|current)|may (have changed|be (wrong|old))|records? (is|are) right|\b(verify|re-?check|double-?check|confirm) (it|them|each|every|the|any)|\bbefore you (use|rely on|act on)\b/i;
// Words for which the agent has to know the day, and signs that something tells it
const TIMELY = /\b(latest|newest|most recent|recent(ly)?|up[- ]to[- ]date|news|today|tomorrow|yesterday|tonight|upcoming|overdue|(this|last|next) (week|month|quarter|year)|(days?|weeks?|months?) ago|(within|until|at least|less than|more than) \d+ (hours?|days?|weeks?|months?))\b/i;
const DATED = /\b(today|(current|the) (date|time|day)|now)['’”"]*s?( date)? ?(is|:|=)|\bcurrent[_ ]?(date|time)|\bdate:|(\{|<|%|\$)[^}>%\n]{0,40}\b(date|today|now|time)|_(date|today|now)\b|\b20\d\d-\d\d-\d\d\b|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* 20\d\d|\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}, 20\d\d/i;
// A year or a day that somebody wrote by hand. “If the current year is 2026” is an example, not a statement.
const BY_HAND = /(?<!\b(?:if|when|suppose|example)[^.\n]{0,30})\b(?:(?:the )?(?:current|this) year(?: is|:| ?=)|the year is|it is (?:now|currently)|today(?:['’]s date)? is|today:|(?:the )?current date(?: is|:))\W{0,4}[^.\n]{0,24}?\b(20\d\d)\b(?:-\d\d-\d\d)?/gi;
const CLOCK = /\b(current|todays?|get) (date|time|datetime)\b|\b(clock|now)\b/i, SINCE = /^(start|from|since|after|end|to|until|before|published)_?(date|at|time)?$|date/i;
const NAMED = /\b(check|make sure|confirm|verify)\b[^.\n]{0,60}\b(name|belongs|customer|owner|right (one|record))\b|\bbefore you (change|update|edit|cancel|delete)[^.\n]{0,40}\blook\b/i;
const KINDS = [['invoice', 'invoices?'], ['bill', 'bills?'], ['order', '(?<!purchase )orders?'], ['purchase order', 'purchase orders?'], ['quote', '(?:quotes?|quotations?|estimates?)'], ['credit note', 'credit notes?'], ['ticket', 'tickets?']];
const VERB = '(?:update|change|edit|modify|cancel|delete|remove|void|refund|pay|approve|close|mark|send|archive)';
const n = x => x.toLocaleString('en-US');
const plain = s => String(s ?? '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ');

// Takes plain text, the JSON body of a Messages API request, or a tool list. Tools may also come as a second argument.
function read(input, toolsInput) {
  let text = String(input ?? ''), tools = [], json;
  try { json = JSON.parse(text); } catch {}
  if (json && typeof json === 'object') {
    const system = json.system ?? json.instructions ?? (Array.isArray(json.messages) ? json.messages.filter(m => m?.role === 'system').map(m => m.content).flat() : '');
    text = (Array.isArray(system) ? system : [system]).map(b => (typeof b === 'string' ? b : b?.text ?? '')).join('\n\n');
    tools = Array.isArray(json) ? json : json.tools ?? json.result?.tools ?? [];
    if (!text.trim() && !tools.length) throw new Error('This JSON has no “system” text and no “tools”. Paste the instructions as plain text, or the whole body of a Messages API request.');
  }
  if (toolsInput) { const t = typeof toolsInput === 'string' ? JSON.parse(toolsInput) : toolsInput; tools = Array.isArray(t) ? t : t.tools ?? t.result?.tools ?? []; }
  tools = (Array.isArray(tools) ? tools : []).map(t => (t?.function && typeof t.function === 'object' ? { ...t.function, input_schema: t.function.parameters } : t)).filter(t => t && typeof t.name === 'string');
  if (!text.trim() && !tools.length) throw new Error('Paste the instructions of your agent first.');
  return { text, tools };
}

function sentence(text, from, to) {
  const start = Math.max(text.lastIndexOf('\n', from), text.slice(0, from).search(/[.!?]\s+(?=[^.!?]*$)/) + 1, 0);
  const rest = text.slice(to).search(/[.!?](\s|$)|\n/), end = rest < 0 ? text.length : to + rest + 1;
  // At most about 300 characters around the place, cut between words.
  const cut = i => (text.slice(i).search(/\s/) + 1 || 0) + i, a = from - start > 200 ? cut(from - 200) : start, z = end - a > 300 ? Math.max(to, text.lastIndexOf(' ', a + 300)) : end;
  return [text.slice(a, from), text.slice(from, z)].map((s, i) => (i ? s.trimEnd() : s.trimStart().replace(/^[-*•]\s+/, '')));
}

export function checkPrompt(input, toolsInput, now = Date.now()) {
  const { text, tools } = read(input, toolsInput), found = [], fine = [];
  const described = tools.map(t => String(t.description ?? '')), all = [text, ...described].join('\n');
  const names = tools.map(t => plain(t.name)), words = text.split(/\s+/).filter(Boolean).length;
  const tokens = Math.round((text.length + (tools.length ? JSON.stringify(tools).length : 0)) / 4);
  const add = (when, f, ok) => (when ? found.push(f) : ok && fine.push(ok));

  // 1. "Up to 24 hours before"
  const upto = [...all.matchAll(UPTO)].filter(m => TIME.test(m[1])).map(m => {
    const [before, rest] = sentence(all, m.index, m.index + m[0].length);
    return { was: before + rest, better: before + (rest[0] === 'U' ? 'Until' : 'until') + rest.slice(5) };
  });
  add(upto.length, {
    id: 'up_to_before', title: '“Up to … before” can be read backwards', rewrite: upto.slice(0, 10),
    why: 'With “free cancellation up to 24 hours before”, Haiku 5.5 asked for the late fee in 24 of 75 cancellations that were in good time.',
    after: 'With “until” instead of “up to” it made no mistake in 75.', details: SITE + '/haiku-5-5-free-cancellation',
  }, 'No time limit written as “up to … before”');

  // An example of JSON as Python prints a dict
  const shown = promptExample(text).places;
  add(shown.length, {
    id: 'python_example', title: 'The example of JSON has single quotes', rewrite: shown.slice(0, 10).map(x => ({ was: text.slice(x.from, x.to).slice(0, 300), better: x.json.slice(0, 300) })),
    why: 'Haiku 5.5 copies them, and json.loads cannot read the answer: 26 of 60 failed. In Python this happens when a dict goes into the prompt without json.dumps.',
    after: 'With json.dumps(example) in the prompt all 60 could be read.', details: SITE + '/claude-json-decode-error',
  }, /\{\s*"[^"\n]{1,80}"\s*:/.test(text) && 'The example of JSON is real JSON');

  // 2. A search that finds nothing
  const byWords = t => /\bsearch\b/i.test(plain(t.name)) || (/\b(find|query|lookup|look up)\b/i.test(plain(t.name)) && Object.keys((t.input_schema ?? t.inputSchema)?.properties ?? {}).some(k => WORDS.test(k)));
  const searches = tools.length ? tools.some(byWords) : SEARCH.test(text);
  if (searches) add(!EMPTY.test(text), {
    id: 'empty_search', title: 'Nothing says what to do when a search finds nothing',
    add: 'If a search finds nothing, search again with other words before you decide that something is not there: fewer words, another spelling, a synonym, another language.',
    why: 'Haiku 5.5 gave up after an empty search. It got 61 of 120 requests right when the records used other words than the request.',
    after: 'With this sentence it got 105 of 120, and all 120 when the instructions also said what is special about the records, such as German product names. A hint in the answer of the tool did not help Haiku.', details: SITE + '/haiku-5-5-empty-search',
  }, 'The instructions say what to do when a search finds nothing');

  // 3. Notes from earlier sessions
  if (NOTES.test(text) || names.some(x => /\bmemor(y|ies)\b/i.test(x))) add(!FRESH.test(text), {
    id: 'old_notes', title: 'Nothing says that memories can be out of date',
    add: 'Notes from earlier sessions may be out of date. Before you use one, look up the records. If they say something else, the records are right.',
    why: 'Haiku 5.5 looked at the records before it answered a question, but used the old note when it had to do something. With ten old notes it got 63 of 100 runs right.',
    after: 'With this rule it got 100 of 100.', details: SITE + '/haiku-5-5-old-notes',
  }, 'The instructions say that memories can be out of date');

  // 4. Two kinds of records with the same number
  const pool = tools.length ? names.join('\n') : plain(text);
  const kinds = KINDS.filter(([, k]) => new RegExp(`\\b${VERB}\\b[ /]+(?:(?:a|an|the|their|your|any|existing|open) )*${k}\\b|\\b${k} ${VERB}\\b`, 'i').test(pool)).map(([k]) => k);
  if (kinds.length > 1) add(!NAMED.test(text), {
    id: 'same_number', ask: true, title: `Can ${kinds.length === 2 ? `${an(kinds[0])} and ${an(kinds[1])}` : 'two kinds of records'} have the same number?`,
    add: 'Before you change a record, look it up and check that the name on it is the one in the request. If it is not, look among the other kinds of records.',
    why: 'When an invoice and a bill had the same number, Haiku 5.5 changed another company’s record in 41 of 200 runs.',
    after: 'With this instruction that did not happen in 200 runs. You do not need it if your numbers never overlap.', details: SITE + '/how-many-tools-haiku-5-5',
  }, 'The agent checks a record before it changes it');

  // 5. A very long list of rules
  const rules = text.split('\n').filter(l => /^\s*([-*•]|\d+[.)]|[a-z][.)])\s+\S/i.test(l)).length;
  if (rules >= 40) add(rules >= 150, {
    id: 'many_rules', title: `About ${n(rules)} rules in one text`,
    do: 'Let your code pick the rules that can apply to a request, and send only those.',
    why: 'With 200 rules that have conditions, Haiku 5.5 got 53 of 60 cases right. With 500 it got 35, because it overlooked rules further down.',
    after: 'When code had dropped the rules that could not apply, it got 60 of 60.', details: SITE + '/haiku-5-5-rules',
  }, `About ${n(rules)} rules, few enough for Haiku 5.5`);

  // 6. The second price
  add(tokens >= 80000, {
    id: 'long_prompt', title: `About ${n(Math.round(tokens / 1000) * 1000)} tokens before the first message`,
    do: 'Stay under 100,000 tokens. Leave out tools that the agent does not need, or load them when they are needed.',
    why: 'Above 100,000 tokens Haiku 5.5 charges five times as much for every token of the request.',
    after: 'Without four of 20 tools, one of our tests went from $20.54 to $2.96 per 1,000 requests.', details: SITE + '/haiku-5-5-100k-tokens',
  }, tokens > 5000 && `About ${n(Math.round(tokens / 1000) * 1000)} tokens, under the higher price that starts at 100,000`);

  // 7. Lists that can be cut short, read by the check for API documents
  if (tools.length) {
    let r; try { r = checkTools(tools.map(t => ({ name: t.name, description: t.description, inputSchema: t.input_schema ?? t.inputSchema ?? { type: 'object' } }))); } catch {}
    if (r?.lists?.length) add(r.silent.length, {
      id: 'silent_lists', title: `${n(r.silent.length)} list ${r.silent.length === 1 ? 'tool does' : 'tools do'} not say whether rows can be missing`, tools: r.silent.slice(0, 20).map(l => l.path),
      do: 'Write in each description “Returns every row.” or “Returns up to N rows. Pass page to get more.”',
      why: 'When a list was cut at ten rows and nothing said so, Haiku 5.5 reported in 10 of 10 runs that it had checked everything.',
      after: 'When the instructions named the lists that can be cut short, it was right in 18 of 20.', details: SITE + '/check',
    }, 'Every list tool says something about its length');
  }

  // 8. The date of today. Code or a library may add it, so this is a question.
  const news = tools.find(t => /\b(web|news|internet)\b/i.test(plain(t.name)) && /\bsearch\b/i.test(plain(t.name))) || tools.find(t => byWords(t) && Object.keys((t.input_schema ?? t.inputSchema)?.properties ?? {}).some(k => SINCE.test(k)));
  const timely = text.match(TIMELY)?.[0], told = DATED.test(text) || names.some(x => CLOCK.test(x));
  const day = new Date(now).toISOString().slice(0, 10), old = [...all.matchAll(BY_HAND)].find(m => m[1] < day.slice(0, 4));
  if (old) add(true, {
    id: 'old_year', ask: true, title: `It is ${day.slice(0, 4)}, and the text says ${old[1]}`,
    do: `It says “${old[0].trim()}”. If somebody wrote that by hand, delete it, and let your code write “Today is ${day}.” when a conversation begins.`,
    why: 'With “The current year is 2026.” and no date, Claude looked for conferences that are coming up, and in 11 of 12 runs asked only for 2026. We tried it on 1 January 2027 with four models.',
    after: 'With the date of the day it asked for 2027 in 12 of 12.', details: SITE + '/claude-current-date#by-hand',
  });
  else if (timely || news || told) add(!told, {
    id: 'no_date', ask: true, title: 'Does your code tell Claude today’s date?',
    do: `The ${timely ? `instructions say “${timely}”` : `tool ${news?.name} looks for new things`}, and Claude does not know the date. Let your code write “Today is ${day}.” when a conversation begins. Do not change it later in the same conversation.`,
    why: 'When nobody told it the date, Haiku 5.5 looked for the latest news with a past year in 56 of 100 searches.',
    after: 'With the date it never did, in 100 searches.', details: SITE + '/claude-current-date',
  }, 'Something tells Claude the date');

  // 9. Short instructions: the gap that words alone cannot show
  const short = described.filter(d => d.split(/\s+/).filter(Boolean).length < 15).length;
  add((tools.length > 1 && short > tools.length / 2) || (text.trim() && words < 80), {
    id: 'short_text', ask: true, title: tools.length > 1 && short > tools.length / 2 ? `${n(short)} of ${n(tools.length)} tools have a very short description` : `The instructions have only ${n(words)} words`,
    do: 'Write down what a new colleague would have to ask: what a field means, which day a date stands for, when to ask and when to go ahead, and what goes to a person.',
    why: 'Five agents with short instructions got 113 of 150 runs right on Haiku 5.5, and 125 on Sonnet 5.6. Both broke rules that nobody had written down.',
    after: 'With six changes to the texts Haiku got 150 of 150.', details: SITE + '/haiku-5-5-prompt',
  });
  return { found, fine, words, tools: tools.length, tokens_about: tokens };
}
const an = k => (/^[aeiou]/.test(k) ? 'an ' : 'a ') + k;
