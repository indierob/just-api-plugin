// Reads a flow exported from Flowise: which steps ask OpenAI for a model that is off or ends soon, and the same flow with a model that Flowise 3.1.x can use.
import { openaiStatus } from './openai-models.js';

const HAND = {
  openAI: 'This node only offers models that are off. Put the ChatOpenAI node in its place.',
  chatOpenAI_LlamaIndex: 'The list of this LlamaIndex node has GPT-5.5 as its only OpenAI model that stays. Choose it by hand.',
  chatOpenAICustom: 'This node sends the old settings whatever the model is. Use the ChatOpenAI node instead.',
};
/** The model we put in: a small one for a small one. */
export const inPlace = model => /mini|nano|3\.5/.test(model) ? 'gpt-5.4-mini' : 'gpt-5.4';

/** flowCheck(text of the exported file) -> { error } or { rows, changed, text } */
export function flowCheck(text, now = new Date()) {
  let flow;
  try { flow = JSON.parse(text); } catch { return { error: 'This is not JSON. In Flowise open the flow, then the menu with the gear, and choose Export. Paste the whole file.' }; }
  if (flow && typeof flow.flowData === 'string') try { flow = JSON.parse(flow.flowData); } catch { /* the check below says it */ }
  if (!Array.isArray(flow?.nodes)) return { error: 'I see no “nodes” in it, so it is not a flow exported from Flowise.' };
  const rows = []; let changed = 0;
  const look = (o, node, provider) => {
    const model = o.modelName.trim(), name = String(node.data?.label || node.data?.name || node.id || 'step').slice(0, 80), row = { step: name, model, provider };
    if (/^azure/i.test(provider)) return /^(gpt|o\d)/.test(model) && rows.push({ ...row, kind: 'azure' });
    if (/^openai\//.test(model)) return rows.push({ ...row, kind: 'openrouter' });
    if (!['chatOpenAI', ...Object.keys(HAND)].includes(provider)) return;
    const own = provider === 'chatOpenAICustom' && o.basepath && !/api\.openai\.com/.test(o.basepath);
    if (own) return rows.push({ ...row, kind: 'elsewhere' });
    const s = openaiStatus(model, now);
    if (s.state === 'on' || s.state === 'unknown') return rows.push({ ...row, kind: s.state === 'on' ? 'stays' : 'unknown' });
    if (HAND[provider]) return rows.push({ ...row, kind: 'hand', state: s.state, date: s.date, say: HAND[provider] });
    const to = inPlace(model), look2 = ['frequencyPenalty', 'presencePenalty'].filter(k => o[k] !== undefined && o[k] !== '' && Number(o[k]) !== 0);
    o.modelName = to; changed++;
    rows.push({ ...row, kind: 'changed', state: s.state, date: s.date, to, penalties: look2.length > 0 });
  };
  const walk = (o, node, provider, key) => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { for (const v of o) walk(v, node, provider); return; }
    if (typeof o.modelName === 'string' && o.modelName.trim()) look(o, node, provider);
    for (const [k, v] of Object.entries(o)) if (v && typeof v === 'object') {
      const base = k.endsWith('ModelConfig') ? k.slice(0, -6) : null;
      walk(v, node, base ? v[base] || o[base] || '' : provider);
    }
  };
  for (const node of flow.nodes) {
    if (node?.data?.name === 'openAIAssistant') rows.push({ step: node.data.label || 'OpenAI Assistant', model: 'Assistants API', provider: 'openAIAssistant', kind: 'hand', state: 'off', date: '2026-08-26', say: 'OpenAI ended the Assistants API. Build this step again as an Agent node.' });
    walk(node?.data?.inputs, node, node?.data?.name || '');
  }
  return { rows, changed, text: JSON.stringify(flow, null, 2) };
}
