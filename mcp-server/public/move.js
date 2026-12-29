// Turns a Messages API request written for an older Claude model into one that a current model accepts, or lists the lines of code to change.
// Every rule is from Anthropic's migration guides, read on 27 December 2026:
// https://platform.claude.com/docs/en/models/opus-5-6/migration-guide, …/sonnet-5-6/migration-guide, …/haiku-5-5/migration-guide
import { BEDROCK, ENDS, nameOf } from './status.js';
export { ENDS, nameOf };
export const TARGETS = { 'claude-opus-5-6': 'Opus 5.6', 'claude-sonnet-5-6': 'Sonnet 5.6', 'claude-haiku-5-5': 'Haiku 5.5' };
const DOCS = 'https://platform.claude.com/docs/en/', guide = to => `${DOCS}models/${to.replace('claude-', '')}/migration-guide`;
const SILENT = /^(opus-4|sonnet-4|haiku-4|\w+-3)/; // These answer without thinking unless a request asks for it.
const SHORT = /^(opus-4(-[1-6])?|sonnet-4(-\d)?|haiku-4-5|\w+-3(-\d)?)$/; // These count fewer tokens for the same text.
const HIGH = /^(opus-(4-[5-8]|5)|sonnet-(4-6|5|5-5))$/; // These run at effort high when a request does not set one.
const FALLBACKS = { 'claude-opus-5-6': ['claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8'], 'claude-sonnet-5-6': ['claude-sonnet-5-5', 'claude-sonnet-5'], 'claude-haiku-5-5': [] };
const OLD_BETAS = /^(context-1m-|interleaved-thinking-|output-128k-|token-efficient-tools-|effort-2025|structured-outputs-2025|computer-use-)/;
const ID = String.raw`(?:(?:[a-z][a-z-]{1,13}\.)?anthropic[./])?claude-(?:3(?:[-.]\d)?-(?:opus|sonnet|haiku)|(?:fable|mythos|opus|sonnet|haiku)-\d+(?:[-.]\d{1,2}(?!\d))?)(?:[-@]\d{8})?(?:-latest)?(?:-v\d(?::\d)?)?`;

const GATEWAY = /anthropic\/|claude-3\.\d|-\d+\.\d{1,2}(?!\d)/; // Anthropic writes 4-5, gateways such as OpenRouter write 4.5 or put anthropic/ in front
const isObject = x => x && typeof x === 'object' && !Array.isArray(x);
const words = x => (typeof x === 'string' ? x : Array.isArray(x) ? x.map(b => (typeof b === 'string' ? b : b?.type === 'text' ? b.text || '' : '')).join('\n') : '');
const n = x => x.toLocaleString('en');
const code = a => a.map(k => `\`${k}\``).join(' and ');

// Which sampling settings a request may hold, in the words of the API: https://just-api.ai/claude-temperature-deprecated
export function samplingFaults(body, version = '2023-06-01') {
  const set = ['temperature', 'top_p', 'top_k'].filter(k => body[k] !== undefined && body[k] !== null), name = nameOf(body.model), v = name?.match(/\d+/g).map(Number);
  if (!v) return []; if (version >= '2026-10-21') return set.map(k => `${k}: Extra inputs are not permitted`);
  const fixed = v[0] > 4 || (v[0] === 4 && v[1] >= 7), late = v[0] > 4 || (v[0] === 4 && v[1] >= 5), gone = fixed ? set.filter(k => k === 'top_k' || body[k] !== (k === 'top_p' ? 0.99 : 1)) : [], when = `when thinking is enabled${v[0] > 4 || v[1] > 5 ? ' or in adaptive mode' : ''}`;
  // With thinking switched on in the request, every model checks this first (tried on the real API, 28 December 2026)
  if (['enabled', 'adaptive'].includes(body.thinking?.type)) {
    if (body.temperature != null && body.temperature !== 1) return [`\`temperature\` may only be set to 1 ${when}.`];
    if (body.top_p != null && body.top_p < 0.95) return [`\`top_p\` must be greater than or equal to 0.95 or unset ${when}.`];
    if (body.top_k != null) return [`\`top_k\` must be unset ${when}.`];
  }
  if (late && body.temperature != null && body.top_p != null && !gone.length) return ['`temperature` and `top_p` cannot both be specified for this model. Please use only one.'];
  return gone.length ? [`\`${gone[0]}\` is deprecated for this model.`] : [];
}
export const newestOf = id => ({ opus: 'claude-opus-5-6', sonnet: 'claude-sonnet-5-6', haiku: 'claude-haiku-5-5' })[(nameOf(id) || '').split('-')[0]] || null;
function newId(id, to) { // { id, ask } where ask is what a person has to look up
  if (GATEWAY.test(id)) return { ask: `The ID \`${id}\` belongs to a gateway. Look up its name for ${TARGETS[to]}.` };
  const region = /^([a-z][a-z-]{1,13})\.anthropic\./.exec(id)?.[1];
  if (region) return { id: `${region}.anthropic.${to}`, ...(region !== 'global' && !/haiku/.test(to) && { ask: `Check that Amazon Bedrock offers ${TARGETS[to]} with the prefix \`${region}\`. The prefix \`global\` works, and may process requests in any region.` }) };
  if (/^anthropic\./.test(id)) return /haiku/.test(to) ? { id: `anthropic.${to}` } : { id: `global.anthropic.${to}`, ask: 'On Amazon Bedrock the ID now starts with `global`, so AWS may process requests in any region. For one geography, look up its prefix.' };
  return { id: to };
}
const verb = date => (Date.parse(date) > Date.now() ? 'switches' : 'switched');
function ended(name, was) {
  if (/(^|\.)anthropic\./.test(was)) return BEDROCK[name] ? `Amazon Bedrock ${verb(BEDROCK[name])} \`${was}\` off on ${BEDROCK[name]}.` : null;
  const day = ENDS[name]; if (day && GATEWAY.test(was)) return `Anthropic ${verb(day)} this model off on ${day}. Ask the gateway whether it still answers.`;
  return day ? `Anthropic ${verb(day)} \`${was}\` off on ${day}.${verb(day) === 'switched' ? ' The Claude API answers it with a 404.' : ''}` : null;
}

// Strict tools and JSON outputs on the 5.6 models refuse keywords that are not part of JSON Schema.
export const KNOWN = new Set('type enum const properties required additionalProperties items prefixItems anyOf allOf oneOf not if then else $ref $defs definitions $id $schema $anchor $comment title description default examples deprecated readOnly writeOnly format contentMediaType contentEncoding contentSchema pattern minLength maxLength minimum maximum exclusiveMinimum exclusiveMaximum multipleOf minItems maxItems uniqueItems contains minContains maxContains minProperties maxProperties patternProperties propertyNames dependentRequired dependentSchemas dependencies unevaluatedItems unevaluatedProperties additionalItems'.split(' '));
// These are refused only on an object, or next to anyOf or $ref. Elsewhere the API takes them and does not enforce them.
export const SOFT = new Set('example ge gt le lt multiple_of max_digits decimal_places'.split(' '));
const MAPS = ['properties', '$defs', 'definitions', 'patternProperties', 'dependentSchemas'], LISTS = ['anyOf', 'allOf', 'oneOf', 'prefixItems'], ONE = ['items', 'additionalProperties', 'not', 'if', 'then', 'else', 'contains', 'propertyNames', 'unevaluatedItems', 'unevaluatedProperties'];
export function cleanSchema(schema, gone = new Set()) {
  if (!isObject(schema)) return schema;
  let s = { ...schema };
  for (const k of MAPS) if (isObject(s[k])) s[k] = Object.fromEntries(Object.entries(s[k]).map(([a, b]) => [a, cleanSchema(b, gone)]));
  for (const k of LISTS) if (Array.isArray(s[k])) s[k] = s[k].map(x => cleanSchema(x, gone));
  for (const k of ONE) if (isObject(s[k])) s[k] = cleanSchema(s[k], gone);
  const empty = s.nullable === true;
  for (const k of Object.keys(s)) if (!KNOWN.has(k)) { gone.add(k); if (k === 'example') s.description = `${s.description ? s.description.replace(/([^.!?])$/, '$1.') + ' ' : ''}Example: ${JSON.stringify(s[k])}`; delete s[k]; }
  if (!empty) return s;
  if (s.anyOf && !s.anyOf.some(x => x?.type === 'null')) return { ...s, anyOf: [...s.anyOf, { type: 'null' }] };
  if (s.enum || 'const' in s || s.allOf || s.$ref) { const { title, description, ...rest } = s; return { ...(title && { title }), ...(description && { description }), anyOf: [rest, { type: 'null' }] }; }
  return s.type ? { ...s, type: [...new Set([].concat(s.type, 'null'))] } : s;
}
const unfit = s => { // Why a schema cannot be strict, or null
  if (!isObject(s)) return null;
  if (s.type === 'object' && s.additionalProperties !== false) return 'every object needs `"additionalProperties": false`';
  const bad = ['oneOf', 'not', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'maxItems', 'uniqueItems'].find(k => k in s) || (s.minItems > 1 && 'minItems');
  if (bad) return `strict tools do not accept \`${bad}\``;
  for (const k of MAPS) for (const x of Object.values(isObject(s[k]) ? s[k] : {})) { const r = unfit(x); if (r) return r; }
  for (const k of LISTS) for (const x of s[k] || []) { const r = unfit(x); if (r) return r; }
  return unfit(s.items);
};

export function convertRequest(input, target) {
  if (!isObject(input) || !('model' in input || 'messages' in input)) throw new Error('This does not look like a request to the Messages API. It needs a model and messages.');
  const body = structuredClone(input), changes = [], todo = [], notes = [], was = String(body.model ?? ''), from = nameOf(was), to = target || newestOf(was) || 'claude-sonnet-5-6';
  if (!TARGETS[to]) throw new Error(`We know the rules of ${Object.keys(TARGETS).join(', ')}.`);
  const at = TARGETS[to], haiku = to === 'claude-haiku-5-5', silent = SILENT.test(from || ''), same = 'claude-' + from === to;

  if (!from) todo.push(`The model is \`${was || 'missing'}\`, not a Claude model that we know. Set \`${to}\`, or the ID your platform uses.`);
  else if (!same) { const x = newId(was, to); if (x.id) { body.model = x.id; changes.push(`\`model\` is now \`${x.id}\`.`); } if (x.ask) todo.push(x.ask); const e = ended(from, was); if (e) notes.push(e); }

  // Thinking
  const kind = isObject(body.thinking) ? body.thinking.type : undefined, lessThinking = () => { if (!body.output_config?.effort) { body.output_config = { ...body.output_config, effort: 'low' }; return ' We set effort `low`, where it thinks least.'; } return ''; };
  let off = false;
  if (kind === 'enabled' || (isObject(body.thinking) && 'budget_tokens' in body.thinking)) {
    const b = body.thinking.budget_tokens; body.thinking = { type: 'adaptive', ...(body.thinking.display && { display: body.thinking.display }) };
    changes.push(`\`thinking\` is now \`adaptive\`. A budget${Number.isFinite(b) ? ` of ${n(b)} tokens` : ''} returns a 400. How much the model thinks is set by \`output_config.effort\`, which is \`medium\` if you leave it out.`);
    if (!body.thinking.display) notes.push('The text of `thinking` blocks is now empty. If you show it to anyone, add `"display": "summarized"` to `thinking`.');
  } else if (kind === 'disabled' || kind === 'between_tools') {
    if (haiku) {
      off = true; if (kind !== 'disabled') { body.thinking = { type: 'disabled' }; changes.push('`thinking` is now `disabled`. Only Sonnet 5.5 accepts `between_tools`.'); }
      if (['xhigh', 'max'].includes(body.output_config?.effort)) todo.push('Thinking can only be off up to effort `high`. Lower the effort or let the model think.');
    } else { delete body.thinking; changes.push(`\`thinking\` removed. ${at} always thinks, and \`${kind}\` returns a 400.${lessThinking()}`); }
  } else if (kind === undefined && (silent || haiku || !from)) notes.push(`${haiku ? 'The model now thinks unless you turn it off' : `${at} always thinks`}, so an answer can start with a \`thinking\` block. Find the text by its \`type\`, not as \`content[0]\`. For less thinking set \`"output_config": {"effort": "low"}\`.`);
  if (HIGH.test(from || '') && !body.output_config?.effort) notes.push('Without `output_config.effort` your request ran at `high`. Now it runs at `medium`. Set `high` to keep the level, or try both.');

  const sampling = ['temperature', 'top_p', 'top_k'].filter(k => k in body);
  for (const k of sampling) delete body[k];
  if (sampling.length) changes.push(`${code(sampling)} removed. Say what you want in the prompt instead.${input.temperature === 0 ? ' For a fixed set of answers use structured outputs or a tool with an `enum`.' : ''}`);

  const messages = Array.isArray(body.messages) ? body.messages : [], last = messages.at(-1);
  if (last?.role === 'assistant' && !(Array.isArray(last.content) && last.content.some(b => /tool_use$/.test(b?.type)))) todo.push(`The last message is from the assistant, to be continued: “${words(last.content).trim().slice(0, 60) || '…'}”. This returns a 400. End with a user message. For JSON use structured outputs, for a fixed opening ask for it in the system prompt.`);

  if (body.output_format) { body.output_config = { ...body.output_config, format: body.output_format }; delete body.output_format; changes.push('`output_format` is now `output_config.format`.'); }

  // Tools
  const tools = Array.isArray(body.tools) ? body.tools : [], own = t => isObject(t) && (!t.type || t.type === 'custom');
  const at20 = tools.findIndex(t => /^computer_20/.test(t?.type || ''));
  if (at20 >= 0) { changes.push(`The tool \`${tools[at20].type}\` is now \`computer_toolset_20260801\`.`); tools[at20] = { type: 'computer_toolset_20260801' }; todo.push(`Computer use works differently in the toolset: drop the old \`anthropic-beta\` header and change your loop as the [guide](${DOCS}agents-and-tools/tool-use/computer-use-tool#migrate-from-computer-20251124) says.`); }
  for (const t of tools) {
    if (t?.type === 'code_execution_20250522') { t.type = 'code_execution_20250825'; changes.push('The tool `code_execution_20250522` is now `code_execution_20250825`.'); }
    if (/^text_editor_202(4|501|504)/.test(t?.type || '')) { changes.push(`The tool \`${t.type}\` is now \`text_editor_20250728\`, named \`str_replace_based_edit_tool\`. It has no \`undo_edit\` command.`); t.type = 'text_editor_20250728'; t.name = 'str_replace_based_edit_tool'; }
    if (!haiku && /^advisor_/.test(t?.type || '') && !/(fable|mythos)-5|opus-5/.test(t.model || '') && t.model !== to) todo.push(`${at} does not accept \`${t.model}\` as its advisor. Use Opus 5 or later${to === 'claude-sonnet-5-6' ? ', Sonnet 5.6' : ''} or a Fable 5 model.`);
  }
  if (haiku && off && tools.length && body.output_config?.format) notes.push('With thinking off and a JSON output format, the model may skip a tool call it needs. Leave thinking on for this request.');
  if (!haiku) {
    const choice = body.tool_choice?.type;
    if (choice === 'any' || choice === 'tool') {
      const name = body.tool_choice.name, t = tools.find(x => x?.name === name); delete body.tool_choice.name; body.tool_choice.type = 'auto';
      changes.push(`\`tool_choice\` is now \`auto\`. ${at} refuses \`any\` and \`tool\`.`);
      todo.push(`The model now decides whether to call a tool. Add a sentence to the system prompt, such as “Always answer by calling ${name ? `\`${name}\`` : 'one of the tools'}, exactly once, for every message.” In [our test](https://just-api.ai/claude-forced-tool-choice) no model skipped the tool after that. Without it, Sonnet 5.6 skipped it in 20 of 55 runs. Your code also needs a plan for an answer without a \`tool_use\` block.`);
      if (own(t) && !t.strict) { const why = unfit(t.input_schema); if (why) notes.push(`To be sure that the arguments of \`${name}\` fit the schema, set \`"strict": true\` on it. First, ${why}.`); else { t.strict = true; changes.push(`\`${name}\` is now \`strict\`, so its arguments always fit the schema.`); } }
    }
    const gone = new Set();
    for (const t of tools) if (own(t) && t.strict && t.input_schema) t.input_schema = cleanSchema(t.input_schema, gone);
    if (body.output_config?.format?.schema) body.output_config.format.schema = cleanSchema(body.output_config.format.schema, gone);
    if (gone.size) changes.push(`${code([...gone])} removed from the schema. ${gone.size > 1 ? 'They are' : 'It is'} not part of JSON Schema, and ${at} refuses most such keywords in strict tools and JSON outputs.${gone.has('nullable') ? ' Where a value may be missing, the type now allows `null`.' : ''}`);
    if (body.output_config?.format || tools.some(t => t?.strict)) notes.push('An answer that does not fit your schema can end with `stop_reason: "schema_enforcement_failed"`. Throw it away and try again. Read JSON only at `end_turn` and run tools only at `tool_use`.');
    const names = new Map();
    for (const s of Array.isArray(body.mcp_servers) ? body.mcp_servers : []) if (typeof s?.name === 'string' && /[^\w-]/.test(s.name)) { const fresh = s.name.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'server'; names.set(s.name, fresh); s.name = fresh; }
    for (const t of tools) if (names.has(t?.mcp_server_name)) t.mcp_server_name = names.get(t.mcp_server_name);
    for (const m of messages) for (const b of Array.isArray(m?.content) ? m.content : []) if (names.has(b?.server_name)) b.server_name = names.get(b.server_name);
    for (const [a, b] of names) changes.push(`The MCP server \`${a}\` is now \`${b}\`. ${at} refuses some characters in these names, such as a colon.`);
  }

  if (body.speed === 'fast') { delete body.speed; changes.push(`\`speed\` removed.${to === 'claude-opus-5-6' ? ' Opus 5.6 has fast mode only on Google Cloud.' : ` ${at} has no fast mode.`}`); }
  if (Array.isArray(body.fallbacks)) { const bad = body.fallbacks.map(f => f?.model ?? f).filter(m => !FALLBACKS[to].includes(m)); if (bad.length) todo.push(haiku ? 'Haiku 5.5 has no `fallbacks` on the server. Remove them and try a declined request again in your own code.' : `\`fallbacks\` may only name ${code(FALLBACKS[to]).replace(/ and (?=.* and )/g, ', ')}. Replace ${code(bad)}, or send \`"default"\`.`); }
  for (const k of ['betas', 'anthropic_beta']) if (Array.isArray(body[k])) {
    const drop = body[k].filter(b => OLD_BETAS.test(b)); body[k] = body[k].filter(b => !OLD_BETAS.test(b)); if (!body[k].length) delete body[k];
    if (drop.length) changes.push(`${code(drop)} removed from \`${k}\`. The model does not need ${drop.length > 1 ? 'them' : 'it'}.`);
  }

  // Room for the answer
  const max = body.max_tokens, thinksNow = !off && (silent || !from || kind === 'disabled' || kind === 'between_tools') && kind !== 'enabled', floor = haiku ? 2000 : tools.length ? 16000 : 2000;
  if (Number.isFinite(max) && !haiku && max > 128000) { body.max_tokens = 128000; changes.push(`\`max_tokens\` is now 128,000, the most that ${at} accepts, also in a batch.`); }
  else if (Number.isFinite(max) && !off && (haiku ? max < floor : thinksNow && max < floor)) todo.push(`\`max_tokens\` is ${n(max)}. Thinking counts towards it, so the answer can be [cut off or empty](https://just-api.ai/claude-empty-response). Raise it${haiku ? '' : `, by about ${tools.length ? '16,000 for an agent' : '1,024 for a chat or a classifier and 16,000 for code and documents'}`}. You pay only for what the model writes.`);
  else if (Number.isFinite(max) && (SHORT.test(from || '') || haiku)) notes.push('The same text counts as about 30% more tokens, so check that `max_tokens` still has room.');

  const prompt = words(body.system) + '\n' + messages.filter(m => m?.role === 'user').map(m => words(m.content)).join('\n');
  if (/<(thinking|reasoning|scratchpad|thoughts?)>/i.test(prompt)) todo.push('The prompt asks for reasoning in tags. The model may decline that. Remove the instruction. If you want to see a summary of the thinking, set `"thinking": {"type": "adaptive", "display": "summarized"}`.');
  if (messages.length > 2 || body.tools) notes.push(`Send earlier messages, the system prompt and the tools back exactly as they were. After a change, a \`thinking\` block from before it ${haiku ? 'can cause' : 'normally causes'} a 400.`);
  if (to === 'claude-opus-5-6') notes.push(`Opus 5.6 needs [30 days of data retention](${guide(to)}). If your organization has an agreement for zero retention, check first whether it covers this model.`);
  notes.push('The model can decline a request. It then answers with status 200 and `stop_reason: "refusal"`.');
  return { from, to, body, changes, todo, notes, fine: !changes.length && !todo.length };
}

// The same rules for a piece of code. It is searched line by line and not changed.
const V = String.raw`["'\x60]?\s*(?:[:=]>?|=>|\()\s*`; // between a key and its value, in JSON, Python, JavaScript, Ruby, Go or PHP
const RULES = [ // [pattern, what to do, true: only on the 5.6 models, 'thinks': not where Haiku 5.5 has thinking switched off]
  [String.raw`budget_?tokens`, () => 'A thinking budget returns a 400. Use `"thinking": {"type": "adaptive"}` and set `output_config.effort`.'],
  [String.raw`thinking[\s\S]{0,60}?type${V}["']disabled["']`, at => `${at} always thinks. Remove \`thinking\` and set \`output_config.effort\` to \`low\`.`, true],
  [String.raw`["']between_tools["']`, () => 'Only Sonnet 5.5 accepts `between_tools`. Remove `thinking` and set `output_config.effort` to `low`.'],
  [String.raw`\btool_?choice[\s\S]{0,60}?type${V}["'](?:any|tool)["']`, at => `${at} refuses a forced tool. Use \`auto\`, [say in the system prompt](https://just-api.ai/claude-forced-tool-choice) when to call the tool, and handle an answer without a \`tool_use\` block.`, true],
  [String.raw`\b(?:temperature|top_?p|top_?k)(?:["']?\s*[:=](?![=\s]*(?:["'{=]|(?:number|float|int|integer|Optional|str|string|z\.)\b))|\(\s*[\d.]+)`, () => 'If this goes to Claude, remove it. The new models refuse `temperature`, `top_p` and `top_k`.'],
  [String.raw`\bmax_?(?:output_?)?tokens${V}(?:1_?\d{3}|\d{1,3})(?![\d_.])`, () => 'If this goes to Claude, set it to 16000 and check for `stop_reason: "max_tokens"`. The new models think first, and thinking counts towards the limit, so the answer can be [cut off or empty](https://just-api.ai/claude-empty-response). You pay only for what the model writes.', 'thinks'],
  [String.raw`role${V}["']assistant["'](?:"[^"\n]*"|'[^'\n]*'|\x60[^\x60]*\x60|[^{}"'\x60])*\}\s*,?\s*\]`, () => 'If this message is there for the model to continue, the request returns a 400. End with a user message.'],
  [String.raw`\bcomputer_20\d{6}\b`, () => `Use \`computer_toolset_20260801\` and change your loop as the [guide](${DOCS}agents-and-tools/tool-use/computer-use-tool#migrate-from-computer-20251124) says.`],
  [String.raw`\btext_editor_202(?:4|501|504)\d+\b`, () => 'Use `text_editor_20250728` with the name `str_replace_based_edit_tool`. It has no `undo_edit` command.'],
  [String.raw`\bcode_execution_20250522\b`, () => 'Use `code_execution_20250825` or later.'],
  [String.raw`\boutput_format["']?\s*[:=](?![=\s]*(?:f?["'\x60]|str\b|string\b|Optional\b))`, () => 'In a request body this belongs in `output_config.format` now. The parse helpers of the SDKs still take it.'],
  [String.raw`\bnullable["']?\s*[:=]\s*true`, at => `In a strict tool or a JSON output ${at} refuses \`nullable\`. Allow \`null\` in the type instead.`, true],
  [String.raw`\bspeed${V}["']fast["']`, at => (/Opus/.test(at) ? 'Opus 5.6 has fast mode only on Google Cloud. Elsewhere remove it.' : 'Remove it. This model has no fast mode.')],
  [String.raw`content(?:["']?\]|\(\))?\s*[?!]?\.?\s*(?:\[\s*0\s*\]|\.?get\(0\)|\.?getFirst\(\)|\.?first)\s*[?!]?(?:\.|->)?\s*(?:(?:as)?text\b|\["text"\]|\['text'\]|type\s*[!=]==?\s*["']text)`, () => 'The first block can be a `thinking` block. Take the blocks whose `type` is `text`, as [this page](https://just-api.ai/claude-content-0-text) shows.'],
  [String.raw`["'](?:context-1m|interleaved-thinking|output-128k|token-efficient-tools|effort-2025|computer-use)-[\d-]+["']`, () => 'The new models do not need this beta header. Remove it.'],
  [String.raw`<(?:thinking|reasoning|scratchpad)>`, () => 'If this asks the model to write down its reasoning, it may decline. Remove the instruction.'],
];
// What the Python package anthropic no longer takes since 1.0 and 2.0. Only in files that import it.
const PYTHON = [
  [String.raw`\b(?:Beta)?MessageParam\(`, () => 'From `anthropic` 2.0 on this is a [TypeError](https://just-api.ai/anthropic-python-upgrade-errors): `Cannot instantiate typing.Union`. Write a dict: `{"role": …, "content": …}`.'],
  [String.raw`\bhttpx\.(?:Client|AsyncClient|Timeout|Limits|Proxy|(?:Async)?HTTPTransport|(?:Mock|ASGI|WSGI)Transport)\(`, () => 'If this goes to Claude’s package, take it from `httpx2`. `anthropic` 1.0 and later [refuse objects of `httpx`](https://just-api.ai/anthropic-python-upgrade-errors#httpx2).'],
  [String.raw`\b(?:HUMAN|AI)_PROMPT\b|\.completions\.create\((?=[\s\S]{0,200}max_tokens_to_sample)`, () => 'Gone from `anthropic` 1.0 on. Use `client.messages.create`.'],
];
export function scanCode(text, target) {
  const src = String(text), line = i => src.slice(0, i).split('\n').length, found = [], ids = [...src.matchAll(new RegExp(ID, 'g'))];
  const tos = [...new Set(target ? [target] : ids.map(m => newestOf(m[0])).filter(Boolean))]; if (!tos.length) tos.push('claude-sonnet-5-6');
  for (const m of ids) {
    const name = nameOf(m[0]), to = target || newestOf(m[0]); if (!to || 'claude-' + name === to) continue;
    const x = newId(m[0], to), e = ended(name, m[0]); found.push({ line: line(m.index), kind: e ? 'ended' : 'newer', found: m[0], ...(x.id && { use: x.id }), do: [x.id && `Use \`${x.id}\`.`, x.ask, e].filter(Boolean).join(' ') });
  }
  const strict = tos.find(t => t !== 'claude-haiku-5-5');
  for (const [re, say, only] of RULES) { if (only === true && !strict || only === 'thinks' && !strict && new RegExp(String.raw`type${V}["']disabled["']`).test(src)) continue; for (const m of src.matchAll(new RegExp(re, 'gi'))) found.push({ line: line(m.index), kind: 'setting', found: m[0].replace(/\s+/g, ' ').slice(0, 80), do: say(TARGETS[strict || tos[0]]) }); }
  if (/^\s*(?:from|import)\s+anthropic\b/m.test(src)) for (const [re, say] of PYTHON) for (const m of src.matchAll(new RegExp(re, 'g'))) found.push({ line: line(m.index), kind: 'package', found: m[0], do: say() });
  const seen = new Set();
  return { to: tos, ids: ids.length, found: found.sort((a, b) => a.line - b.line).filter(f => { const k = f.line + f.do; return !seen.has(k) && seen.add(k); }) };
}
// JSON is converted, anything else is searched as code.
export function move(text, target) {
  const s = String(text ?? '').trim(); if (!s) throw new Error('Paste a request or some code first.');
  let json; try { json = JSON.parse(s); } catch { }
  if (isObject(json) && ('model' in json || 'messages' in json)) return { kind: 'request', ...convertRequest(json, target) };
  if (isObject(json?.params)) return { kind: 'request', ...convertRequest(json.params, target) }; // one entry of a batch
  const r = scanCode(s, target); if (!r.ids && !r.found.length) throw new Error('We found no Claude model and none of the settings that changed. Paste the JSON body of a request, or the code that sends it.');
  return { kind: 'code', ...r };
}
