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
function fill(text, values, seen, during = new Set()) {
  return String(text).replace(/{{\s*"?([^{}]*?)"?\s*}}/g, (all, inside) => {
    const name = inside.split('|')[0].replace(/["\s]/g, '');
    if (!/^[\w.:/+-]+$/.test(name)) return all;
    if (values[name] !== undefined && values[name] !== '') return String(values[name]);
    if (/^(current_(time|calendar|hour)|now$|date$|time$|day$|system__time)/i.test(name)) { seen.time = true; return MOMENT; }
    if (/^(user_number|customer\.number|system__caller_id|caller(_id|_number)?|from_number)$/i.test(name)) { seen.caller = true; return CALLER; }
    if (during.has(name)) return `[${name}, from the call so far]`;
    seen.open.add(name);
    return all;
  });
}

// A conversation flow of Retell: every node becomes a step with its conditions, every tool that a node calls stays a tool.
const SIGN = { '==': 'is', '!=': 'is not', '>': 'is more than', '>=': 'is at least', '<': 'is less than', '<=': 'is at most', contains: 'contains', not_contains: 'does not contain', exists: 'is known', not_exist: 'is not known' };
function condition(c) {
  if (!c) return '';
  if (typeof c === 'string') return c.trim();
  const eq = (c.equations || []).map(e => `${e.left} ${SIGN[e.operator] || e.operator}${/exist/.test(e.operator) ? '' : ` ${e.right ?? ''}`}`);
  const said = c.type === 'equation_prompt' ? (c.prompt_condition?.prompt || '') : (c.prompt || '');
  return [...eq, said.trim()].filter(Boolean).join(c.operator === '||' ? ' or ' : ' and ');
}
export function flow(doc) {
  const tools = [...(doc.tools || [])], notes = [], away = new Set(), nodes = [...(doc.nodes || [])], entry = {}, back = {};
  // A component stored in the file is a flow of its own: its steps join the others, and its ends lead to where the component leads.
  const parts = new Map((doc.components || []).map(c => [c.conversation_flow_component_id || c.component_id || c.id || c.name, c]));
  for (let i = 0; i < nodes.length && nodes.length < 2000; i++) {
    const n = nodes[i];
    if (n.type !== 'component') continue;
    const part = parts.get(n.component_id);
    if (!part?.nodes?.length) { away.add(n.name || n.component_id); continue; }
    const own = id => `${n.id}/${id}`, move = e => e && { ...e, ...(e.destination_node_id ? { destination_node_id: own(e.destination_node_id) } : {}) };
    entry[n.id] = own(part.start_node_id || part.nodes[0].id);
    tools.push(...(part.tools || []));
    for (const x of part.nodes) {
      const y = { ...x, id: own(x.id), edges: (x.edges || []).map(move) };
      for (const k of Object.keys(x)) if (/_edge$|^edge$/.test(k)) y[k] = move(x[k]);
      if (x.type === 'end') back[y.id] = n;
      nodes.push(y);
    }
  }
  const steps = nodes.filter(n => n.type !== 'note' && !entry[n.id]), title = {}, used = new Set();
  for (const n of steps) {
    let t = (n.name || n.id).trim(), k = 2;
    while (used.has(t)) t = `${(n.name || n.id).trim()} ${k++}`;
    used.add(t); title[n.id] = t;
  }
  const to = id => { let at = id, k = 0; while (entry[at] && k++ < 50) at = entry[at]; return title[at] ? `step "${title[at]}"` : ''; };
  const exits = n => {
    const out = (n.edges || []).map(e => [condition(e.transition_condition), to(e.destination_node_id)]);
    for (const [k, when] of [['skip_response_edge', 'After you have said it'], ['always_edge', 'After the caller has answered'], ['success_edge', 'It worked'], ['failed_edge', 'It did not work'], ['edge', 'It did not work'], ['else_edge', 'Otherwise']]) if (n[k]) out.push([when, to(n[k].destination_node_id)]);
    return out.filter(([w, t]) => w && t).map(([w, t]) => `- ${w.replace(/\s+/g, ' ').replace(/[.:]$/, '')}: go on to ${t}.`);
  };
  const text = n => {
    const i = n.instruction || {}, say = (i.text || i.prompt || '').trim(), t = tools.find(x => x.tool_id === n.tool_id), lines = [];
    if (say && i.type === 'static_text') lines.push(`Say: "${say}"`); else if (say) lines.push(say);
    if (n.type === 'function') { if (t?.name) lines.push(`Call the tool ${t.name}.`); else away.add(n.name || n.tool_id); }
    if (n.type === 'transfer_call' || n.type === 'agent_swap') { lines.push('Call the tool transfer_call.'); if (!tools.some(x => x.name === 'transfer_call')) tools.push({ type: 'transfer_call', name: 'transfer_call', description: 'Puts the call through to a person or to another agent.' }); }
    if (n.type === 'sms') { lines.push('Call the tool send_sms.'); if (!tools.some(x => x.name === 'send_sms')) tools.push({ type: 'send_sms', name: 'send_sms' }); }
    if (n.type === 'mcp') { const name = n.mcp_tool_name || n.name; lines.push(`Call the tool ${name}.`); away.add(name); }
    if (n.type === 'extract_dynamic_variables') lines.push(`Note from the call: ${(n.variables || []).map(v => `${v.name}${v.description ? ` (${v.description.trim().replace(/[.]$/, '')})` : ''}`).join('; ')}.`);
    if (n.type === 'press_digit' || n.type === 'code') away.add(n.name || n.type);
    if (n.type === 'end') lines.push(back[n.id] ? `This part is done. ${exits(back[n.id]).length ? 'Then:' : ''}`.trim() : 'The call ends here.');
    if (n.type === 'subagent' && n.tool_ids?.length) { const names = n.tool_ids.map(id => tools.find(x => x.tool_id === id)?.name).filter(Boolean); if (names.length) lines.push(`Tools for this step: ${names.join(', ')}.`); }
    const when = condition(n.global_node_setting?.condition).replace(/[.]$/, '');
    return [`## Step "${title[n.id]}"`, ...(when ? [`Go here when: ${when}.`] : []), ...lines, ...exits(back[n.id] || n)].join('\n');
  };
  for (const n of nodes) for (const t of n.tools || []) if (!tools.some(x => x.name === t.name)) tools.push(t);
  const body = steps.filter(n => !n.global_node_setting).map(text), any = steps.filter(n => n.global_node_setting);
  const start = to(doc.start_node_id || doc.nodes[0]?.id);
  if (away.size) notes.push(`Not in this file, or only possible in a real call: ${[...away].join(', ')}. Add what the agent needs from it to the prompt.`);
  notes.push(`The ${steps.length} nodes of the conversation flow are written as ${steps.length} steps of one prompt. ${doc.flex_mode ? 'The flow runs in flex mode, where Retell joins the nodes too.' : 'Retell shows the model one node at a time.'}`);
  if (doc.knowledge_base_ids?.length) notes.push('The knowledge base is not in this file. Add what the agent needs from it to the prompt.');
  const prompt = [doc.global_prompt, `The call goes through steps.${start ? ` It begins at ${start}.` : ''} Do what the step says. As soon as one of its conditions is met, go on to the step it names, also several times in one turn.`, ...body,
    ...(any.length ? ['These steps are possible at any moment of the call:', ...any.map(text)] : [])].filter(Boolean).join('\n\n');
  // What the call itself fills in: an extraction step, or the answer of a tool.
  const during = new Set([...nodes.flatMap(n => [...(n.variables || []).map(v => v.name), ...Object.keys(n.response_variables || {}), n.execution_status_variable].filter(v => typeof v === 'string')), ...tools.flatMap(t => Object.keys(t.response_variables || {}))].filter(Boolean));
  return { prompt, tools, notes, during };
}

// A workflow of ElevenLabs: nodes and edges are objects by ID. What a node adds to the main prompt becomes the step.
function workflow(agent, w) {
  const all = Object.entries(w.nodes || {}), tools = [...(agent.prompt.tools || [])], away = new Set(), edges = Object.entries(w.edges || {}), title = {}, used = new Set();
  const steps = all.filter(([, n]) => n.type !== 'start');
  for (const [id, n] of steps) { const name = (n.label || { end: 'End', phone_number: 'Put the call through', standalone_agent: 'Pass on to another agent' }[n.type] || id).trim(); let t = name, k = 2; while (used.has(t)) t = `${name} ${k++}`; used.add(t); title[id] = t; }
  const when = c => !c ? '' : c.type === 'unconditional' ? 'Always' : c.type === 'result' ? (c.successful ? 'It worked' : 'It did not work') : c.type === 'llm' ? c.condition : c.label || '';
  const exits = id => {
    const out = edges.flatMap(([e, x]) => [x.source === id && x.forward_condition ? [e, when(x.forward_condition), x.target] : null, x.target === id && x.backward_condition ? [e, when(x.backward_condition), x.source] : null]).filter(x => x && title[x[2]]);
    const order = all.find(([k]) => k === id)?.[1].edge_order || [], place = e => (order.includes(e) ? order.indexOf(e) : order.length);
    return out.sort((a, b) => place(a[0]) - place(b[0])).map(([, c, to]) => { if (!c) away.add(`a condition of "${title[id] || 'the start'}"`); return `- ${(c || 'A value that is not in this file').replace(/\s+/g, ' ').replace(/[.:]$/, '')}: go on to step "${title[to]}".`; });
  };
  const text = ([id, n]) => {
    const own = n.conversation_config?.agent?.prompt || {}, lines = [own.prompt, n.additional_prompt].filter(Boolean).map(x => x.trim());
    for (const t of own.tools || []) if (!tools.some(x => x.name === t.name)) tools.push(t);
    if (n.type === 'say') { const m = n.message || {}; lines.splice(0, lines.length, m.type === 'prompt' || m.prompt ? (m.prompt || m.text || '') : `Say: "${m.text || m.literal || ''}"`); }
    if (n.type === 'phone_number' || n.type === 'standalone_agent') { lines.push('Call the tool transfer_to_number.'); if (!tools.some(x => x.name === 'transfer_to_number')) tools.push({ type: 'system', name: 'transfer_to_number', params: { system_tool_type: 'transfer_to_number' } }); }
    if (n.type === 'tool') for (const t of n.tools || []) { const known = tools.find(x => x.id === t.tool_id || x.tool_id === t.tool_id || x.name === t.tool_id); if (known) lines.push(`Call the tool ${known.name}.`); else away.add(`the tool ${t.tool_id}`); }
    if (n.type === 'start_procedure') away.add(`the procedure ${n.procedure_id}`);
    if (n.additional_tool_ids?.length && n.type === 'override_agent') { const lost = n.additional_tool_ids.filter(t => !tools.some(x => x.id === t || x.tool_id === t)); if (lost.length) away.add(`${lost.length} tool${lost.length > 1 ? 's' : ''} of "${title[id]}"`); }
    if (n.type === 'end') lines.push('The call ends here.');
    return [`## Step "${title[id]}"`, ...lines, ...exits(id)].join('\n');
  };
  const body = steps.map(text), first = all.filter(([, n]) => n.type === 'start').flatMap(([id]) => exits(id)), notes = [`The ${steps.length} nodes of the workflow are written as ${steps.length} steps of one prompt. ElevenLabs shows the model one node at a time.`];
  if (away.size) notes.push(`Not in this file: ${[...away].join(', ')}. Add what the agent needs from it to the prompt or the tools.`);
  return { prompt: [agent.prompt.prompt, 'The call goes through steps. Do what the step says. As soon as one of its conditions is met, go on to the step it names, also several times in one turn.', first.length ? `The call begins here:\n${first.join('\n')}` : '', ...body].filter(Boolean).join('\n\n'), tools, notes };
}

export function voiceAgent(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null;
  let from, prompt, raw, during, values = {};
  const notes = [], eleven = doc.conversation_config?.agent, inside = doc.conversationFlow || doc.conversation_flow;
  if (inside && Array.isArray(inside.nodes)) doc = inside;
  if (doc.response_engine && !doc.general_prompt) {
    const e = doc.response_engine;
    if (e.type === 'retell-llm') return { from: 'Retell', stop: `This file is the voice side of the agent. Its prompt and tools are in its response engine:\n\n  curl https://api.retellai.com/get-retell-llm/${e.llm_id || '<llm_id>'} -H "Authorization: Bearer $RETELL_API_KEY" -o retell.json` };
    if (e.type === 'conversation-flow') return { from: 'Retell', stop: `This file is the voice side of the agent. Its steps and tools are in its conversation flow:\n\n  curl https://api.retellai.com/get-conversation-flow/${e.conversation_flow_id || '<conversation_flow_id>'} -H "Authorization: Bearer $RETELL_API_KEY" -o retell.json` };
    return { from: 'Retell', stop: 'This agent runs on your own model server, so its prompt is not at Retell. Write it into a text file and pass --instructions.' };
  }
  if (Array.isArray(doc.nodes) && doc.nodes.length && (doc.start_node_id || 'global_prompt' in doc) && doc.nodes.every(n => n && typeof n === 'object' && n.type)) {
    from = 'Retell'; const f = flow(doc);
    prompt = f.prompt; raw = f.tools; during = f.during; values = doc.default_dynamic_variables || {}; notes.push(...f.notes);
  } else if (typeof doc.general_prompt === 'string' || Array.isArray(doc.general_tools)) {
    from = 'Retell';
    const states = Array.isArray(doc.states) ? doc.states : [];
    prompt = [doc.general_prompt, ...states.map(s => s.state_prompt && `## ${s.name}\n${s.state_prompt}`)].filter(Boolean).join('\n\n');
    raw = [...(doc.general_tools || []), ...states.flatMap(s => s.tools || [])];
    values = doc.default_dynamic_variables || {};
    if (states.length) notes.push(`The ${states.length} states are joined into one prompt. Retell shows the model one state at a time.`);
    if (doc.knowledge_base_ids?.length) notes.push('The knowledge base is not in this file. Add what the agent needs from it to the prompt.');
  } else if (eleven?.prompt) {
    from = 'ElevenLabs';
    // GET /v1/convai/tools/<id> wraps a tool in tool_config. Such answers can be pasted into "tools" as they are.
    const agent = { ...eleven, prompt: { ...eleven.prompt, tools: (eleven.prompt.tools || []).map(t => (t.tool_config ? { ...t.tool_config, id: t.id } : t)) } }, apart = (eleven.prompt.tool_ids || []).filter(id => !agent.prompt.tools.some(t => t.id === id));
    prompt = agent.prompt.prompt || ''; raw = agent.prompt.tools;
    if (apart.length && (!raw.length || raw.some(t => t.id))) notes.push(`${apart.length} tool${apart.length > 1 ? 's are' : ' is'} stored apart from the agent. Get each with GET https://api.elevenlabs.io/v1/convai/tools/<id> and put it into "tools" of the prompt in this file: ${apart.join(', ')}.`);
    values = eleven.dynamic_variables?.dynamic_variable_placeholders || {};
    if (Object.values(doc.workflow?.nodes || {}).some(n => n.type !== 'start' && n.type !== 'end')) { const w = workflow(agent, doc.workflow); prompt = w.prompt; raw = w.tools; notes.push(...w.notes); }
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
  prompt = fill(prompt, values, seen, during).trim();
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
