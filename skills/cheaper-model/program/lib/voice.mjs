// Reads a phone agent as Retell, Vapi or ElevenLabs return it, and gives its prompt and its tools the way the Claude API takes them.
// Nothing is sent anywhere. What only the platform can do (hang up, press keys, change voices) is left out and named in `notes`.
const MOMENT = 'Tuesday 12 January 2027, 09:20', CALLER = '+44 7700 900112';
const empty = () => ({ type: 'object', properties: {} });

// A parameter that the platform fills in itself never reaches the model.
const fixed = p => p && (p.const !== undefined || p.dynamic_variable || p.is_system_provided || p.is_omitted || (p.constant_value !== undefined && p.constant_value !== null && p.constant_value !== ''));
function plain(p) {
  if (!p || typeof p !== 'object') return empty();
  const s = {};
  for (const k of ['type', 'description', 'format', 'pattern', 'default', 'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'additionalProperties']) if (p[k] !== undefined && p[k] !== null && p[k] !== '') s[k] = p[k];
  if (Array.isArray(p.enum) && p.enum.length) s.enum = p.enum;
  if (p.items) s.items = plain(p.items);
  if (p.properties) {
    const own = Object.entries(p.properties).filter(([, v]) => !fixed(v));
    s.type ||= 'object';
    s.properties = Object.fromEntries(own.map(([k, v]) => [k, plain(v)]));
    const need = (Array.isArray(p.required) ? p.required : []).filter(k => k in s.properties);
    if (need.length) s.required = need;
  }
  return s;
}
const join = parts => {
  const all = parts.filter(Boolean).map(plain), required = [...new Set(all.flatMap(s => s.required || []))];
  return { type: 'object', properties: Object.assign({}, ...all.map(s => s.properties || {})), ...(required.length ? { required } : {}) };
};

const PLATFORM_ONLY = /^(end_?call|press_?digit|extract_dynamic_variable|agent_swap|bridge_transfer|cancel_transfer|dtmf|voicemail(_detection)?|language_detection|skip_turn|play_keypad_touch_tone|transfer_to_agent|handoff|sip_request)$/i;
const TRANSFER = /^(transfer_?call|transfer_to_number|escalate_chat|warm_transfer)$/i;

function tool(t) {
  const type = t.system_tool_type || t.params?.system_tool_type || t.type || '', f = t.function || t, name = f.name || t.name || type, description = f.description || t.description || '';
  if (PLATFORM_ONLY.test(type) || (type === 'system' && !TRANSFER.test(name))) return { skip: name };
  if (TRANSFER.test(type) || (type === 'system' && TRANSFER.test(name))) return { name, description: description || 'Puts the call through to a person.', input_schema: { type: 'object', properties: { reason: { type: 'string', description: 'why, in one sentence' } } } };
  if (/^(send_sms|sms)$/.test(type)) return { name, description: description || 'Sends a text message to the caller.', input_schema: { type: 'object', properties: { message: { type: 'string', description: 'the text of the message' } }, required: ['message'] } };
  if (type === 'webhook' && t.api_schema) {
    const a = t.api_schema, path = a.path_params_schema && { properties: a.path_params_schema, required: Object.keys(a.path_params_schema) };
    return { name, description, input_schema: join([path, a.query_params_schema, a.request_body_schema]) };
  }
  if (type === 'integration_app') return { name, description, input_schema: join(Array.isArray(t.parameters) ? t.parameters : [t.parameters]) };
  if (type === 'apiRequest') return { name, description, input_schema: join([t.body]) };
  const schema = f.parameters || t.input_schema || t.parameters;
  if (!schema && !['custom', 'code', 'function', 'client', 'mcp', 'webhook'].includes(type)) return { unknown: name };
  return { name, description, input_schema: Array.isArray(schema) ? empty() : join([schema]) };
}

// {{current_time_Europe/London}}, {{now}} and {{user_number}} get one fixed value, so that a test means the same tomorrow.
function fill(text, values, seen) {
  return String(text).replace(/{{\s*"?([^{}]*?)"?\s*}}/g, (all, inside) => {
    const name = inside.split('|')[0].replace(/["\s]/g, '');
    if (values[name] !== undefined && values[name] !== '') return String(values[name]);
    if (/^(current_(time|calendar|hour)|now$|date$|time$|day$|system__time)/i.test(name)) { seen.time = true; return MOMENT; }
    if (/^(user_number|customer\.number|system__caller_id|caller(_id|_number)?|from_number)$/i.test(name)) { seen.caller = true; return CALLER; }
    seen.open.add(name);
    return all;
  });
}

export function voiceAgent(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null;
  let from, prompt, raw, values = {};
  const notes = [], eleven = doc.conversation_config?.agent;
  if (doc.response_engine && !doc.general_prompt) {
    const e = doc.response_engine;
    if (e.type === 'retell-llm') return { from: 'Retell', stop: `This file is the voice side of the agent. Its prompt and tools are in its response engine:\n\n  curl https://api.retellai.com/get-retell-llm/${e.llm_id || '<llm_id>'} -H "Authorization: Bearer $RETELL_API_KEY" -o retell.json` };
    return { from: 'Retell', stop: 'This agent runs on a conversation flow or on your own model server. just-api reads single-prompt and multi-prompt agents of Retell. For a flow, write its rules into a text file and pass --instructions.' };
  }
  if (Array.isArray(doc.nodes) && 'global_prompt' in doc) return { from: 'Retell', stop: 'This is a conversation flow. just-api reads single-prompt and multi-prompt agents of Retell. For a flow, write its rules into a text file and pass --instructions.' };
  if (typeof doc.general_prompt === 'string' || Array.isArray(doc.general_tools)) {
    from = 'Retell';
    const states = Array.isArray(doc.states) ? doc.states : [];
    prompt = [doc.general_prompt, ...states.map(s => s.state_prompt && `## ${s.name}\n${s.state_prompt}`)].filter(Boolean).join('\n\n');
    raw = [...(doc.general_tools || []), ...states.flatMap(s => s.tools || [])];
    values = doc.default_dynamic_variables || {};
    if (states.length) notes.push(`The ${states.length} states are joined into one prompt. Retell shows the model one state at a time.`);
    if (doc.knowledge_base_ids?.length) notes.push('The knowledge base is not in this file. Add what the agent needs from it to the prompt.');
  } else if (eleven?.prompt) {
    from = 'ElevenLabs';
    prompt = eleven.prompt.prompt || ''; raw = eleven.prompt.tools || [];
    values = eleven.dynamic_variables?.dynamic_variable_placeholders || {};
    if (doc.workflow && Object.keys(doc.workflow.nodes || {}).length > 1) notes.push('The workflow is not read, only the main prompt and its tools.');
    if (eleven.prompt.tool_ids?.length && !raw.length) notes.push(`${eleven.prompt.tool_ids.length} tools are stored apart from the agent. Put them into "tools" of the prompt in this file.`);
    if (eleven.prompt.knowledge_base?.length) notes.push('The knowledge base is not in this file. Add what the agent needs from it to the prompt.');
  } else if (doc.model && typeof doc.model === 'object' && (Array.isArray(doc.model.messages) || Array.isArray(doc.model.tools))) {
    from = 'Vapi';
    prompt = (doc.model.messages || []).filter(m => m.role === 'system' && m.content).map(m => m.content).join('\n\n'); raw = doc.model.tools || [];
    if (doc.model.toolIds?.length) notes.push(`${doc.model.toolIds.length} tool${doc.model.toolIds.length > 1 ? 's are' : ' is'} stored apart from the assistant. Get each with GET /tool/<id> and put it into "tools" of the model in this file.`);
  } else return null;
  const tools = [], skipped = [], unknown = [], names = new Set();
  for (const t of raw) {
    const x = tool(t);
    if (x.skip) skipped.push(x.skip);
    else if (x.unknown) unknown.push(x.unknown);
    else if (x.name && !names.has(x.name)) { names.add(x.name); tools.push(x); }
  }
  const seen = { open: new Set() };
  prompt = fill(prompt, values, seen).trim();
  for (const t of tools) t.description = fill(t.description, values, seen);
  if (skipped.length) notes.push(`Left out, because they only make sense in a real call: ${[...new Set(skipped)].join(', ')}.`);
  if (unknown.length) notes.push(`Not read, because this file does not say what they take: ${[...new Set(unknown)].join(', ')}.`);
  if (seen.time) notes.push(`The current time is fixed at ${MOMENT}, so that the test means the same tomorrow.`);
  if (seen.caller) notes.push(`The caller's number is ${CALLER}.`);
  if (seen.open.size) notes.push(`These variables have no value yet. Write one into the prompt file: ${[...seen.open].map(n => `{{${n}}}`).join(', ')}.`);
  prompt += '\n\nYou get the call so far as text. Do what is needed now. What you write at the end is what you say next.';
  return { from, prompt, tools, notes };
}

export const CALLS = 'It answers the phone. Write every "request" as the call so far, one line for each turn, starting with "You:" or "Caller:". End with the turn of the caller after which the agent has to act, with all it needs for that already said. Give the first line the number the call comes from, like [Call from 07700 900112].';
