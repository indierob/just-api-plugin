// Which OpenAI models are switched off, when, and what a request to the next model needs. Runs in the browser and on a server.
// All dates and replacements: https://developers.openai.com/api/docs/deprecations . Azure and gateways can have other dates.
import { FIRST_PAGE, firstItem } from './first-item.js';
import { behind, NAMES, nameTests } from './name-check.js';
export { behind, NAMES };
export const READ = '28 December 2026', SOURCE = 'https://developers.openai.com/api/docs/deprecations';

// [date, the replacement in OpenAI's list, names]. A name stands for its dated versions too, unless one of them has its own line.
// Where the replacement has gone as well, its own replacement is taken. A dash: the list names none.
const T = `2027-01-06 gpt-realtime-2.1-mini tts-1 tts-1-hd gpt-4o-mini-tts
2027-01-14 gpt-6-luna gpt-4o gpt-4o-mini gpt-4.1 gpt-4.1-mini
2027-01-20 gpt-realtime-2.1 gpt-realtime gpt-4o-realtime
2027-01-20 gpt-realtime-2.1-mini gpt-realtime-mini gpt-4o-mini-realtime
2027-01-20 gpt-audio-1.5 gpt-audio gpt-4o-audio gpt-audio-mini gpt-4o-mini-audio
2027-02-10 gpt-image-2.6-sunburst gpt-image-2
2027-02-26 gpt-transcribe whisper-1 gpt-4o-transcribe gpt-4o-mini-transcribe gpt-4o-transcribe-diarize
2027-04-01 gpt-6.2-sol gpt-5.1 gpt-5.3-codex
2027-04-01 gpt-6-luna gpt-5.4-nano
2027-06-01 gpt-realtime-2.1 gpt-realtime-2
2027-06-01 gpt-live-1.1 gpt-live-1
2026-12-11 gpt-6.2-sol gpt-5 gpt-5-pro o3 o3-pro
2026-12-11 gpt-6.1-terra gpt-5-mini
2026-12-11 gpt-6-luna gpt-5-nano
2026-12-01 gpt-image-2.6-sunburst gpt-image-1.5 gpt-image-1-mini chatgpt-image-latest
2026-10-23 gpt-5.6-sol gpt-4 gpt-4-1106-preview gpt-4-turbo gpt-4o-2024-05-13 o1 o1-pro o3-mini
2026-10-23 gpt-5.6-terra gpt-3.5-turbo gpt-3.5-turbo-0125 o4-mini
2026-10-23 gpt-5.6-luna gpt-4.1-nano
2026-10-23 gpt-image-2.5-sunburst gpt-image-1
2026-09-28 gpt-5.6-terra gpt-3.5-turbo-instruct gpt-3.5-turbo-1106 babbage-002 davinci-002
2026-08-10 gpt-5.6-sol gpt-5.2-chat-latest gpt-5.3-chat-latest
2026-07-23 gpt-5.6-sol gpt-5-chat-latest gpt-5-codex gpt-5.1-chat-latest gpt-5.1-codex gpt-5.1-codex-max gpt-5.2-codex o3-deep-research o4-mini-deep-research
2026-07-23 gpt-5.6-terra computer-use-preview gpt-4o-search-preview gpt-4o-mini-search-preview gpt-5.1-codex-mini
2026-05-12 - dall-e-2 dall-e-3
2026-05-07 gpt-realtime-1.5 gpt-4o-realtime-preview
2026-05-07 gpt-realtime-mini gpt-4o-mini-realtime-preview
2026-05-07 gpt-audio-1.5 gpt-4o-audio-preview
2026-05-07 gpt-audio-mini gpt-4o-mini-audio-preview
2026-03-26 gpt-5 gpt-4-0125-preview gpt-4-turbo-preview gpt-4-0314
2026-02-17 gpt-5.1-chat-latest chatgpt-4o-latest
2025-10-27 o4-mini o1-mini
2025-07-28 o3 o1-preview
2025-07-14 gpt-4.1 gpt-4.5-preview
2025-06-06 gpt-4o gpt-4-32k
2024-12-06 gpt-4o gpt-4-vision-preview`.split('\n').map(l => l.split(' '));
const END = new Map(T.flatMap(([date, use, ...names]) => names.map(n => [n, { date, use }])));
/** Every line of the list: [{ date, use, names }], for the calendar. */
export const ENDING = T.map(([date, use, ...names]) => ({ date, use, names }));
const after = use => (use === '-' ? null : END.has(use) ? after(END.get(use).use) : use);
const SERVED = new Set('gpt-6.3-astra gpt-6.2-astra gpt-6-astra gpt-6.2-sol gpt-6.1-sol gpt-6-sol gpt-6.1-terra gpt-6-luna gpt-5.6-sol gpt-5.6-terra gpt-5.6-luna gpt-5.5 gpt-5.4 gpt-5.4-mini gpt-5.2'.split(' '));

export const baseOf = id => { const s = String(id ?? '').replace(/^.*[/]/, '').replace(/^ft:([^:]+):.*$/, '$1'); return END.has(s) || SERVED.has(s) ? s : s.replace(/-\d{4}-\d{2}-\d{2}$/, '').replace(/-0613$/, ''); };
export const day = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
// The old voices ended together with their address, so a new name alone is refused there.
export const VOICE = /^(tts-1|tts-1-hd|gpt-4o-mini-tts)$/, VOICES = 'https://just-api.ai/openai-tts-shutdown';
// { id, name, state: 'off' | 'soon' | 'on' | 'unknown', date, use, say, page }
export function openaiStatus(id, now = Date.now()) {
  const name = baseOf(id), e = END.get(name);
  if (!e) return SERVED.has(name) ? { id, name, state: 'on', say: 'Served, with no end date yet.' } : { id, name, state: 'unknown', say: `Not in our list of ${READ}.` };
  const off = Date.parse(e.date) <= now;
  return { id, name, state: off ? 'off' : 'soon', date: e.date, use: after(e.use), say: `OpenAI ${off ? 'switched' : 'switches'} it off on ${day(e.date)}.${VOICE.test(name) ? ' No model is left for /v1/audio/speech, so a new name there is refused.' : ''}`, ...(VOICE.test(name) ? { page: VOICES } : {}) };
}

// o1 and o3 are common names in code, so they count only in quotes.
const NAME = /(?<![\w.-])(?:gpt-[a-z0-9][\w.-]*|chatgpt-[\w.-]+|o[134]-(?:mini|pro|preview|deep-research)[\w-]*|(?<=["'`](?:openai[/:])?)o[13](?:-\d{4}-\d{2}-\d{2})?(?=["'`])|dall-e-[23]|whisper-1|tts-1(?:-hd)?|babbage-002|davinci-002|computer-use-preview[\d-]*)(?![\w])/g;
// 'o1' in quotes is often an order or an object. It counts as a model where the line or the file speaks of one.
const about = (src, i) => src.trim().length < 40 || /openai|\bgpt-\d/i.test(src) || /model|llm|engine/i.test(src.slice(src.lastIndexOf('\n', i) + 1, (src.indexOf('\n', i) + 1 || src.length + 1) - 1));
export function openaiIn(text, now, also) { // every OpenAI model of our list that a text names, once, with its lines. `also(name)` lets others in
  const src = String(text ?? ''), by = new Map(), tests = nameTests(src); let line = 1, at = 0;
  for (const m of src.matchAll(NAME)) {
    for (; at < m.index; at++) if (src[at] === '\n') line++;
    const k = m[0].replace(/[.-]+$/, ''); if (openaiStatus(k).state === 'unknown' && !also?.(k)) continue;
    if (/^o[13]$/.test(k) && !about(src, m.index)) continue;
    if (/^(gpt-5|o[13])$/.test(k) && tests.has(line)) continue;
    if (!by.has(k)) by.set(k, []); const l = by.get(k); if (l.at(-1) !== line) l.push(line);
  }
  const rank = { off: 0, soon: 1, on: 2 };
  return [...by].map(([id, lines]) => ({ ...openaiStatus(id, now), lines })).sort((a, b) => rank[a.state] - rank[b.state]);
}

// A request body for one of the models that end, rewritten for GPT-6 Luna so that it does the same as before. Returns { body, changes, notes }.
// Rules: https://developers.openai.com/api/docs/models/gpt-6-luna and https://developers.openai.com/api/docs/guides/latest-model/gpt-6-astra
export function toLuna(request) {
  const b = structuredClone(request), chat = Array.isArray(b.messages), changes = [], notes = [], was = baseOf(b.model), old = /^(gpt-[34]|chatgpt)/.test(was);
  const tools = !!(b.tools?.length || b.functions?.length), effort = chat ? b.reasoning_effort : b.reasoning?.effort;
  const set = e => { if (chat) b.reasoning_effort = e; else b.reasoning = { ...b.reasoning, effort: e }; };
  const rename = (from, to) => { b[to] ??= b[from]; delete b[from]; changes.push(`\`${from}\` is now \`${to}\`.`); };
  b.model = 'gpt-6-luna'; changes.push(`\`${request.model}\` is now \`gpt-6-luna\`.`);
  if (chat && 'max_tokens' in b) rename('max_tokens', 'max_completion_tokens');
  if (old && effort !== 'none') { set('none'); changes.push(`\`${chat ? 'reasoning_effort' : 'reasoning.effort'}\` is \`none\`, because ${was} did not reason either. Without this line the model reasons at \`medium\`${chat && tools ? ', and the API refuses your tools' : ''}.`); }
  else if (chat && tools && effort !== 'none') { set('none'); changes.push('`reasoning_effort` is `none`: Chat Completions takes tools only like that. To keep the reasoning, move this request to the Responses API.'); }
  else if (effort === 'minimal') { set('low'); changes.push('The effort `minimal` is now `low`. GPT-6 Luna has no `minimal`.'); }
  const now = chat ? b.reasoning_effort : b.reasoning?.effort;
  if (now !== 'none') for (const k of ['temperature', 'top_p', 'top_logprobs', ...(chat ? ['logprobs'] : [])]) if (k in b) { delete b[k]; changes.push(`\`${k}\` is gone. The API refuses it while the model reasons.`); }
  for (const k of ['presence_penalty', 'frequency_penalty']) if (k in b) { delete b[k]; changes.push(`\`${k}\` is gone. In [Comet’s test](https://www.comet.com/site/blog/gpt-4o-retirement-what-breaks/) against the real API every request with it failed.`); }
  if (chat && 'stop' in b) { delete b.stop; changes.push('`stop` is gone. GPT-6 Luna takes no stop sequences, so ask for the end you want in the instructions, or cut the answer in your code.'); }
  if (chat && b.n === 1) { delete b.n; changes.push('`n` is gone. One answer is the default, and newer models refuse even `1`.'); }
  else if (chat && 'n' in b) notes.push('Newer models refuse `n`. Send the request more than once instead.');
  if ('prompt_cache_retention' in b) { delete b.prompt_cache_retention; b.prompt_cache_options = { ...b.prompt_cache_options, ttl: '30m' }; changes.push('`prompt_cache_retention` is now `prompt_cache_options.ttl`.'); }
  if (/^ft:/.test(request.model)) notes.push('Your model is fine-tuned. What it learned is not in GPT-6 Luna, so test it first.');
  return { body: b, changes, notes };
}

// Calls that name no model: the library picks one. Read from the requests of the newest releases, 28 December 2026 (tests/openai-switch/defaults.py).
// newer: what a release after that one does. The pasted code does not say which release is installed, so both are told.
const PICKS = [
  { by: 'LangChain', call: 'ChatOpenAI()', model: 'gpt-3.5-turbo', when: /langchain/i, not: /browser_use/, re: /\bChatOpenAI\s*\(/g },
  { by: 'LangChain', call: 'OpenAI()', model: 'gpt-3.5-turbo-instruct', when: /from langchain[\w.]* import [^\n]*(?<!\w)OpenAI\b|\{[^}]*(?<!\w)OpenAI\b[^}]*\}\s*from\s*['"]@langchain\/openai/, re: /(?<![\w.])OpenAI\s*\(/g },
  { by: 'LlamaIndex', call: 'OpenAI()', model: 'gpt-3.5-turbo', when: /from llama_index[\w.]*openai[\w.]* import [^\n]*(?<!\w)OpenAI\b/, re: /(?<![\w.])OpenAI\s*\(/g },
  { by: 'LlamaIndex', call: 'as_query_engine()', model: 'gpt-3.5-turbo', when: /from llama_index/, not: /\bllm\b/i, re: /\.as_(?:query|chat)_engine\s*\(/g, maybe: true }, // Settings.llm can be set in another file
  { by: 'LiveKit Agents', call: 'openai.LLM()', model: 'gpt-4.1', newer: 'That was up to livekit-agents 1.9.7. Since 1.9.8 (31 December 2026) it asks for gpt-5.4.', when: /livekit/, re: /(?<!\w)openai\.LLM\s*\(/g },
  { by: 'Pipecat', call: 'OpenAILLMService()', model: 'gpt-4.1', when: /pipecat/, re: /\bOpenAILLMService\s*\(/g },
  { by: 'LiveKit Agents', call: 'openai.TTS()', model: 'gpt-4o-mini-tts', newer: 'That was up to livekit-agents 1.9.7. Since 1.9.8 (31 December 2026) it asks for gpt-realtime-2.1-mini, which has no end date.', when: /livekit/, re: /(?<!\w|new\s+)openai\.TTS\s*\(/g },
  { by: 'LiveKit Agents for Node', call: 'new openai.TTS()', model: 'tts-1', when: /livekit/, re: /\bnew\s+openai\.TTS\s*\(/g },
  { by: 'Pipecat', call: 'OpenAITTSService()', model: 'gpt-4o-mini-tts', when: /pipecat/, re: /\bOpenAITTSService\s*\(/g },
  // Libraries that let a model judge answers, read on 31 December 2026 (tests/evaljudge)
  { by: 'Ragas', call: 'evaluate()', model: 'gpt-4o-mini', when: /from ragas import [^\n]*\bevaluate\b|\bragas\.evaluate\b/, not: /\bllm\s*=/, re: /(?<![\w.]|def )(?:ragas\.)?evaluate\s*\(/g, maybe: true },
  { by: 'MLflow', call: 'a judge from mlflow.genai.scorers', model: 'gpt-4.1-mini', when: /mlflow\.genai/, not: /MLFLOW_GENAI_JUDGE_DEFAULT_MODEL|databricks/i, re: /(?<!\w)(?:RetrievalRelevance|RetrievalSufficiency|RetrievalGroundedness|ToolCallEfficiency|ToolCallCorrectness|Guidelines|ExpectationsGuidelines|RelevanceToQuery|Safety|Correctness|Fluency|Equivalence|UserFrustration|ConversationCompleteness|make_judge)\s*\(/g },
  { by: 'TruLens', call: 'OpenAI()', model: 'gpt-4o-mini', when: /from trulens[\w.]*openai[\w.]* import [^\n]*(?<!\w)OpenAI\b/, re: /(?<![\w.])OpenAI\s*\(/g },
  { by: 'Evidently', call: 'a descriptor …LLMEval()', model: 'gpt-4o-mini', when: /evidently/, re: /(?<!\w)[A-Z]\w*LLMEval\s*\(/g, column: true }, // the first text names a column
  { by: 'VideoSDK Agents', call: 'OpenAITTS()', model: 'gpt-4o-mini-tts', when: /videosdk/, re: /\bOpenAITTS\s*\(/g },
];
function inside(src, i) { // the text between the bracket at i and its partner
  let deep = 0, q = '';
  for (let k = i; k < src.length && k < i + 4000; k++) { const c = src[k];
    if (q) { if (c === '\\') k++; else if (src.startsWith(q, k)) { k += q.length - 1; q = ''; } continue; }
    if (c === '"' || c === "'" || c === '`') { q = src.startsWith(c.repeat(3), k) ? c.repeat(3) : c; k += q.length - 1; }
    else if (c === '(') deep++; else if (c === ')' && !--deep) return src.slice(i + 1, k); }
  return null;
}
export function unnamed(text, now) { // [{ by, call, model, lines, state, date, use, maybe }]
  const src = String(text ?? ''), out = [];
  for (const p of PICKS) { if (!p.when.test(src) || p.not?.test(src)) continue; const lines = [];
    for (const m of src.matchAll(p.re)) { const args = inside(src, m.index + m[0].length - 1), row = src.slice(src.lastIndexOf('\n', m.index) + 1, m.index);
      if (args === null || /^\s*(#|\/\/|\*|class\b|def\b|from\b|import\b)/.test(row) || (!p.maybe && (/\bmodel|engine|deployment|base_?url|api_base|\*\*|\.\.\./i.test(args) || /^\s*(["'`]|[\w.]+\s*$)/.test(p.column ? /provider/.test(args) ? '"' : '' : args)))) continue;
      lines.push(src.slice(0, m.index).split('\n').length); }
    if (lines.length) out.push({ ...openaiStatus(p.model, now), by: p.by, call: p.call, model: p.model, lines: [...new Set(lines)], ...(p.newer ? { newer: p.newer } : {}), ...(p.maybe ? { maybe: true } : {}) }); }
  return out;
}

// A request for a model that reasons, such as gpt-5: OpenAI's own replacement. With tools in Chat Completions only GPT-6 Luna is left, without reasoning.
const QUICK = /^(gpt-3\.5-turbo|gpt-4|gpt-4-turbo|chatgpt-4o-latest|gpt-4\.1-nano)(-\d{4}(-\d{2}-\d{2})?|-preview|-\d{4}-preview)?$/, THINKS = /^(gpt-5|gpt-5-mini|gpt-5\.1|o1|o3|o3-mini|o4-mini)$/;
export function toCurrent(request, now) {
  const was = baseOf(request.model), { state, use } = openaiStatus(request.model, now); if (state === 'on' || !use) return null;
  const chat = Array.isArray(request.messages), tools = !!(request.tools?.length || request.functions?.length);
  if (use === 'gpt-6-luna' && !/realtime|audio|image/.test(was)) return toLuna(request);
  if (QUICK.test(was) || (THINKS.test(was) && chat && tools)) { const r = toLuna(request); r.notes.push(`OpenAI’s list names \`${use}\` for \`${was}\`. ${QUICK.test(was) ? 'GPT-6 Luna costs less, and OpenAI recommends it for the newer GPT-4o and GPT-4.1.' : `With tools it reasons only in the Responses API. If your agent needs the reasoning, move it there and use \`${use}\`.`}`); return r; }
  if (!THINKS.test(was)) return null;
  const b = structuredClone(request), changes = [`\`${request.model}\` is now \`${use}\`.`], e = chat ? b.reasoning_effort : b.reasoning?.effort;
  b.model = use;
  if (e === 'minimal' || e === 'none') { if (chat) b.reasoning_effort = 'low'; else b.reasoning = { ...b.reasoning, effort: 'low' }; changes.push(`The effort \`${e}\` is now \`low\`. The replacement has no \`${e}\`.`); }
  const drop = (k, why) => { if (k in b) { delete b[k]; changes.push(`\`${k}\` is gone. ${why}`); } };
  for (const k of ['temperature', 'top_p', 'logprobs', 'top_logprobs']) drop(k, 'The API refuses it while the model reasons.');
  for (const k of ['presence_penalty', 'frequency_penalty', ...(chat ? ['stop'] : [])]) drop(k, 'Models that reason do not take it.');
  if (chat && 'max_tokens' in b) { b.max_completion_tokens ??= b.max_tokens; delete b.max_tokens; changes.push('`max_tokens` is now `max_completion_tokens`.'); }
  if (chat && b.n === 1) drop('n', 'One answer is the default, and newer models refuse even `1`.');
  if ('prompt_cache_retention' in b) { delete b.prompt_cache_retention; b.prompt_cache_options = { ...b.prompt_cache_options, ttl: '30m' }; changes.push('`prompt_cache_retention` is now `prompt_cache_options.ttl`.'); }
  return { body: b, changes, notes: [] };
}

// Code, an n8n workflow or a request body: which models end when, what else to look at, and the corrected request where there is one.
// A check in front of an agent that asks one of these models. OpenAI Guardrails for Python and Mastra let the question pass, by default, when the check cannot run.
export const GUARDS = 'https://just-api.ai/guardrails-gpt-4-1-mini-shutdown';
export function guarded(text, lines) { // those of the lines that belong to such a check: its other settings are at most five lines away
  const s = String(text ?? ''), near = [/guardrail/i.test(s) && /\bconfidence_threshold\b/, /mastra/i.test(s) && /\b(ModerationProcessor|PromptInjectionDetector|PIIDetector|LanguageDetector)\s*\(/].filter(Boolean);
  if (!near.length) return []; const rows = s.split('\n');
  return lines.filter(n => rows.slice(Math.max(0, n - 6), n + 5).some(l => near.some(re => re.test(l))));
}
export function openaiCheck(text, now) {
  const src = String(text ?? ''), models = openaiIn(src, now), late = models.filter(m => m.state !== 'on'), out = { models, late, look: [], unnamed: unnamed(src, now), behind: behind(src) };
  let j; try { j = JSON.parse(src); } catch {}
  if (j && typeof j.model === 'string' && (Array.isArray(j.messages) || 'input' in j)) { const r = toCurrent(j, now); if (r) out.request = r; return out; }
  const nodes = (Array.isArray(j) ? j : j?.nodes)?.filter?.(n => n?.type && openaiIn(JSON.stringify(n.parameters ?? {}), now).some(m => m.state !== 'on'));
  if (nodes?.length) { // From version 1.3 of n8n's OpenAI node on, the Responses API is on unless the node says otherwise.
    out.nodes = nodes.map(n => ({ name: n.name, model: openaiIn(JSON.stringify(n.parameters), now).filter(m => m.state !== 'on').map(m => m.id).join(', '), chat: /lmChatOpenAi$/.test(n.type) && (!(n.typeVersion >= 1.3) || n.parameters?.responsesApiEnabled === false) })); return out; }
  if (out.behind.length) out.look.push({ lines: out.behind.map(b => b.line), say: `This looks at the model’s name, and knows GPT-5 but not GPT-6. GPT-6 Luna then gets what an old model gets, such as \`max_tokens\`, and the API refuses it.${out.behind[0].fix ? ` With GPT-6: \`${out.behind[0].fix.slice(0, 200)}\`` : ''}${out.behind.some(b => b.minimal) ? ' Send the effort `none` in place of `minimal` there.' : ''}`, page: NAMES });
  const first = firstItem(src); if (first.length) out.look.push({ lines: first.map(f => f.line), say: `This takes the text from the first item of the answer.${{ js: 1, py: 1, go: 1 }[first[0].lang] && first[0].by !== 'http' ? ' OpenAI’s library has the whole text in `' + (first[0].lang === 'go' ? 'resp.OutputText()' : 'response.output_text') + '`.' : ''} A model that reasons can put its reasoning first, and then the text is missing.`, page: FIRST_PAGE });
  if (!late.length && !out.unnamed.length) return out;
  const guards = guarded(src, late.flatMap(m => m.lines)); if (guards.length) out.look.push({ lines: guards.sort((a, b) => a - b), say: 'This model decides in a guardrail. When it is off, such a check can let every question through without an error.', page: GUARDS });
  const chat = /chat\.completions|chat\/completions/.test(src), lines = re => src.split('\n').flatMap((l, i) => (re.test(l) ? [i + 1] : [])).slice(0, 5);
  const add = (re, say) => { const l = lines(re); if (l.length) out.look.push({ lines: l, say }); };
  add(/\bmax_?tokens\b/i, 'Chat Completions calls the limit `max_completion_tokens` now. The Responses API calls it `max_output_tokens`.');
  add(/\btemperature\b|\btop_?p\b/i, 'Refused while the model reasons. Take it out, or set the effort to `none`.');
  if (chat) add(/\bstop\s*[=:]\s*\[?\s*["']/, 'GPT-6 Luna takes no stop sequences. Take `stop` out.');
  if (chat) add(/\btools\b|\bfunctions\b/, 'Chat Completions takes tools with GPT-6 Luna only with `reasoning_effort: "none"`. The Responses API has no such limit.');
  return out;
}
