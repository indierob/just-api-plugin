// What the Messages API refuses in a request, as far as one can tell from the request alone. Used by `just-api mock` and by /claude-api-error-400. The rules are from
// Anthropic's documentation, read on 27 December 2026: https://platform.claude.com/docs/en/models/opus-5-6/migration-guide (and sonnet-5-6, haiku-5-5),
// https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration and …/reference/blocks
import { faults } from './fix.js';
import { roomOf } from './grammar.js';
import { historyFaults } from './history.js';
import { ENDS, nameOf, samplingFaults, TARGETS } from './move.js';
import { outputFaults, overLimit } from './structured.js';

export const isObject = x => x && typeof x === 'object' && !Array.isArray(x);
export const list = c => (typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c.filter(isObject) : []);
export const isThinking = b => /thinking$/.test(b.type || ''), called = c => c.some(b => /tool_use$/.test(b.type || '')), own = t => !t.type || t.type === 'custom';

// Tools that no Claude model takes. The messages are the ones people report, see https://just-api.ai/claude-tool-schema-errors
export const UNFIT = /input_schema|\.custom\.name|Tool names must be unique/;
function badTools(tools) {
  const out = [], names = tools.filter(isObject).map(t => t.name);
  tools.forEach((t, i) => {
    if (!isObject(t) || !own(t)) return;
    const at = `tools.${i}.custom`, x = t.input_schema, keys = isObject(x?.properties) ? Object.keys(x.properties) : [];
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(t.name || '')) out.push(`${at}.name: String should match pattern '^[a-zA-Z0-9_-]{1,128}$'`);
    if (!isObject(x)) return out.push(`${at}.input_schema: Field required`);
    if (['oneOf', 'allOf', 'anyOf'].some(k => k in x)) out.push(`${at}.input_schema: input_schema does not support oneOf, allOf, or anyOf at the top level`);
    if (keys.some(k => !/^[a-zA-Z0-9_.-]{1,64}$/.test(k))) out.push(`${at}.input_schema.properties: Property keys should match pattern '^[a-zA-Z0-9_.-]{1,64}$'`);
    if (faults(x).length) out.push(`${at}.input_schema: JSON schema is invalid. It must match JSON Schema draft 2020-12`);
  });
  if (new Set(names).size < names.length) out.push('tools: Tool names must be unique.');
  return out;
}

// Schemas of strict tools and JSON outputs, see https://just-api.ai/claude-structured-output-errors
export const NARROW = /output_config\.format\.|output_format\.schema|\(at .*\)$|^Too many strict|^Schemas contains/;
export const ROOM = /^The compiled grammar is too large|^Schema is too complex/;
export function schemas(b) {
  const out = [], notes = [], all = [], sum = { tools: 0, optional: 0, unions: 0 }; let later = /-5-6$/.test(nameOf(b.model) || '');
  const look = (at, schema) => {
    all.push({ name: at, tool: at.startsWith('tools'), schema });
    const r = outputFaults(schema, { model: b.model }), place = x => (x.at === 'the schema' ? '' : ` (at ${x.at})`); later = r.later; sum.optional += r.optional; sum.unions += r.unions;
    r.refused.slice(0, 4).forEach(x => out.push(`${at}: ${x.message}${place(x)}`)); if (r.refused.length > 4) out.push(`${at}: and ${r.refused.length - 4} more (at other places)`);
    for (const x of r.notes) if (/refers to itself|only return \{\}/.test(x.text)) notes.push(`${at}${x.at === 'the schema' ? '' : `.${x.at}`}: ${x.text} https://just-api.ai/claude-structured-output-errors`);
  };
  (Array.isArray(b.tools) ? b.tools : []).forEach((t, i) => { if (t?.strict && own(t) && isObject(t.input_schema)) { sum.tools++; look(`tools.${i}.custom`, t.input_schema); } });
  for (const [name, f] of [['output_config.format', b.output_config?.format], ['output_format', b.output_format]]) if (isObject(f)) {
    for (const k of Object.keys(f)) if (!['type', 'schema'].includes(k)) out.push(`${name}.${k}: Extra inputs are not permitted`);
    if (f.schema !== undefined) look(`${name}.schema`, f.schema);
  }
  const said = [...out, ...overLimit(sum, later)];
  return { refused: said.length || !b.model ? said : roomOf(all, b.model).refused, notes };
}

// What the model in the request answers with a 400 or a 404. Each entry: { status, message }, in the words of the API where the documentation gives them.
export function refusals(b, { version = '2023-06-01', beta = '' } = {}) {
  const out = [], no = (message, status = 400) => out.push({ status, message }), name = nameOf(b.model), id = `claude-${name}`, haiku = id === 'claude-haiku-5-5';
  if (!Array.isArray(b.messages) || !b.messages.length) no('messages: Field required');
  if (!(b.max_tokens > 0)) no('max_tokens: Field required');
  if (ENDS[name] && Date.parse(ENDS[name]) < Date.now()) no(`model: ${b.model}`, 404);
  for (const m of badTools(Array.isArray(b.tools) ? b.tools : [])) no(m);
  for (const m of schemas(b).refused) no(m);
  for (const m of samplingFaults(b, version)) no(m);
  if (b.messages?.length) for (const f of historyFaults(b.messages, { model: b.model })) if (!['end', 'system'].includes(f.code)) no(f.message);
  if (!TARGETS[id]) return out;
  const kind = b.thinking?.type, effort = b.output_config?.effort;
  if (kind === 'enabled') no('thinking.type: "enabled" is not supported for this model. Use "adaptive".');
  if (kind === 'between_tools' || (kind === 'disabled' && (!haiku || ['xhigh', 'max'].includes(effort)))) no(`thinking.type: "${kind}" is not supported for this model${haiku && kind === 'disabled' ? ` at effort ${effort}` : ''}.`);
  if (!haiku && ['any', 'tool'].includes(b.tool_choice?.type)) no('tool_choice: type "tool" and "any" are not supported for this model.');
  const messages = Array.isArray(b.messages) ? b.messages : [], last = messages.at(-1);
  if (last?.role === 'assistant' && !called(list(last.content)) && !isThinking(list(last.content).at(-1) || {})) no('This model does not support assistant message prefill. The conversation must end with a user message.');
  if (b.output_format && !/structured-outputs-2025-11-13/.test(beta)) no('output_format: Extra inputs are not permitted');
  messages.forEach((m, i) => list(m?.content).filter(isThinking).forEach(x => {
    if (m.role !== 'assistant') return no(`messages.${i}: a thinking block belongs in an assistant message.`);
    if (x.cache_control) no(`messages.${i}: a thinking block cannot have cache_control.`);
  }));
  return out;
}
