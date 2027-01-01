// What a Zapier step with an OpenAI model needs before OpenAI ends that model.
// The actions, their keys and their fields come from Zapier's own public list: https://zapier.com/apps/chatgpt/integrations.md (read on 29 December 2026). We have no Zapier account.
import { openaiStatus, openaiIn, day } from './openai-models.js';

const CHAT = 'The app ChatGPT (OpenAI)', AI = 'AI by Zapier';
// kind: new = OpenAI's Responses API, no temperature field. old = Chat Completions, with Temperature and Top P. calls = Chat Completions with function calling. The others have no model you can choose, or none that is left.
export const STEPS = [
  { id: 'conversation', app: CHAT, name: 'Conversation', kind: 'new', limit: true, keys: ['conversation_responses_api'] },
  { id: 'analyze', app: CHAT, name: 'Analyze Text', kind: 'new', keys: ['analyze_text_responses_api'] },
  { id: 'extract', app: CHAT, name: 'Extract Structured Data', kind: 'new', keys: ['extract_structured_data_responses_api'] },
  { id: 'old-conversation', app: CHAT, name: 'Conversation (Legacy)', kind: 'old', next: 'Conversation', keys: ['chat_completion_memory'] },
  { id: 'old-extract', app: CHAT, name: 'Extract Structured Data (Legacy)', kind: 'calls', next: 'Extract Structured Data', keys: ['extract_structured_data'] },
  { id: 'old-text', app: CHAT, name: 'Summarize, Classify or Analyze Text Sentiment (Legacy)', kind: 'old', next: 'Analyze Text', keys: ['summarize_text', 'classify_text', 'analyze_text_sentiment'] },
  { id: 'email', app: CHAT, name: 'Write an Email', kind: 'old', next: 'Conversation', keys: ['write_email'] },
  { id: 'prompt', app: CHAT, name: 'Send Prompt', kind: 'prompt', keys: ['send_prompt'] },
  { id: 'images', app: CHAT, name: 'Analyze Images', kind: 'zapier', keys: ['analyze_images_responses_api'] },
  { id: 'vision', app: CHAT, name: 'Analyze Image Content With Vision (Legacy)', kind: 'vision', keys: ['analyze_image_content_with_vision'] },
  { id: 'speech', app: CHAT, name: 'Convert Text to Speech', kind: 'speech', keys: ['text_to_speech'] },
  { id: 'transcription', app: CHAT, name: 'Create Transcription', kind: 'whisper', keys: ['create_transcription'] },
  { id: 'ai', app: AI, name: 'with a model of Zapier', kind: 'ai', keys: [] },
  { id: 'ai-key', app: AI, name: 'with your own OpenAI key', kind: 'key', keys: [] },
];
export const MODELS = ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-4.1-nano', 'gpt-5', 'gpt-5-mini', 'gpt-5-nano', 'o4-mini', 'o3', 'o3-mini', 'o1', 'gpt-4', 'gpt-4-turbo', 'gpt-3.5-turbo'];
const next = s => /^(gpt-4|chatgpt|gpt-3)/.test(s.name) ? 'gpt-6-luna' : s.use ?? 'gpt-6-luna', luna = 'GPT-6 Luna';

export function zapAdvice(step, model, now = Date.now()) { // { state: 'off' | 'soon' | 'look' | 'on' | 'unknown', date, set: [what to do] }
  const s = STEPS.find(x => x.id === step) ?? step;
  if (s.kind === 'prompt') return { state: 'off', date: '2026-09-28', set: ['By Zapier’s help this action works with only three models, babbage-002, davinci-002 and gpt-3.5-turbo-instruct. OpenAI has ended all three.', 'Build the step again with “Conversation”, model gpt-6-luna.'] };
  if (s.kind === 'speech') return { state: now >= Date.parse('2027-01-06') ? 'off' : 'soon', date: '2027-01-06', set: ['OpenAI ends tts-1, tts-1-hd and gpt-4o-mini-tts that day, and no other model works at that address.', 'Use the speech step of another provider in the Zap.'] };
  if (s.kind === 'whisper') return { state: now >= Date.parse('2027-02-26') ? 'off' : 'soon', date: '2027-02-26', set: ['Zapier says this action uses Whisper, and it lists no field for the model. So Zapier has to change it, not you.', 'Look at this step again in February.'] };
  if (s.kind === 'zapier') return { state: 'on', set: ['Zapier lists no field for the model here, so Zapier chooses it.', 'Test the step once after 14 January.'] };
  if (s.kind === 'vision') return { state: 'look', set: ['You cannot choose the model here. In June 2024 Zapier moved this action to gpt-4o, which ends on 14 January 2027. We do not know whether Zapier has changed it since.', 'Build the step again with “Analyze Images”, which Zapier recommends, and test it.'] };
  const m = openaiStatus(model, now), ends = m.state === 'off' || m.state === 'soon', r = { state: m.state, date: m.date, set: [] };
  if (!ends) return r;
  const to = next(m);
  if (s.kind === 'calls') r.set.push(`Build the step again with “${s.next}”, model ${to}. Zapier recommends that action.`, 'The legacy one uses OpenAI’s function calling in Chat Completions. The new model takes that only without reasoning, and we find no field that switches the reasoning off.');
  else if (s.kind === 'ai') r.set.push(`Open the list of models and choose “Auto” or ${luna}. With “Auto”, Zapier picks a model that is available.`, 'Zapier’s help does not say what happens to a step that names the old model.');
  else r.set.push(`Model: choose ${to}.`);
  if (model === 'gpt-4o' && s.kind === 'ai') r.set.push(`By Zapier’s list, GPT-4o costs 5 tasks for each run and ${luna} 1. ${luna} cannot use tools there.`);
  if (s.kind === 'old') r.set.push('Empty the fields Temperature and Top P. OpenAI refuses them while the new model reasons, and we find no field that switches the reasoning off.', `Test the step. If OpenAI still complains about a field, build it again with “${s.next}”, which Zapier recommends.`);
  if (s.limit) r.set.push('Your limit of tokens, if you set one: raise it. The new model also reasons inside it, and the answer can end early.');
  return r;
}

const EXPORT = /^(chatgpt|openai)/i, name = n => n.title || '';
function* nodes(x, zap) { // every step of an export, with the name of its Zap
  if (Array.isArray(x)) for (const v of x) yield* nodes(v, zap);
  else if (x && typeof x === 'object') { if (typeof x.selected_api === 'string') { yield { n: x, zap }; return; } const z = x.nodes && x.title ? x.title : zap; for (const v of Object.values(x)) yield* nodes(v, z); }
}
const picked = p => Object.entries(p ?? {}).filter(([k, v]) => /model/i.test(k) && typeof v === 'string' && v).map(([, v]) => v.replace(/^openai[/:]/, ''))[0];
export function zapExport(text, now = Date.now()) {
  const doc = JSON.parse(String(text).replace(/^\uFEFF/, '')), all = [...nodes(doc, null)], items = [];
  for (const { n, zap } of all) {
    const it = { zap, id: n.id, name: name(n) }, model = picked(n.params);
    if (EXPORT.test(n.selected_api)) {
      const s = STEPS.find(x => x.keys.includes(n.action)) ?? { kind: 'new', name: n.action }, a = zapAdvice(s, model ?? '', now);
      if (a.state === 'unknown' && !model) continue;
      if (/\{\{/.test(model ?? '')) items.push({ ...it, step: s.name, model, state: 'unknown', set: ['The name comes from another step. Look at what stands there.'] }); else items.push({ ...it, step: s.name, model: model ?? null, ...a });
    } else if (model && ['off', 'soon'].includes(openaiStatus(model, now).state)) items.push({ ...it, step: n.selected_api.replace(/(CLI)?API(@.*)?$/, ''), model, ...zapAdvice({ kind: 'key' }, model, now) });
    else if (/api\.openai\.com/.test(JSON.stringify(n.params ?? {}))) for (const s of openaiIn(JSON.stringify(n.params), now)) if (s.state !== 'on') items.push({ ...it, step: 'your own request to OpenAI', model: s.id, state: s.state, date: s.date, set: [`Write ${next(s)} in the request.`] });
  }
  const rank = { off: 0, soon: 1, look: 2, unknown: 3, on: 4 };
  return { zaps: new Set(all.map(a => a.zap)).size, steps: all.length, items: items.sort((a, b) => rank[a.state] - rank[b.state]) };
}
export { day };
