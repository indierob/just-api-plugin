// Which OpenAI models a Make (make.com) scenario asks for, when each one ends, and what to set in its module.
// Make's names of the fields and modules: https://apps.make.com/openai-modules. We have no Make account: this reads the exported blueprint and changes nothing.
import { openaiStatus, openaiIn, day, VOICE } from './openai-models.js';

// What Make sends in place of these names, by its own notices of February and March 2026. The old name can still show in the module.
const MOVED = new Map([['chatgpt-4o-latest', 'gpt-4o-2024-08-06'], ...['gpt-4-0314', 'gpt-4-1106-preview', 'gpt-4-0125-preview', 'gpt-4-turbo-preview'].map(m => [m, 'gpt-4.1'])]);
const IMAGES = /^(gpt-image-1-mini|gpt-image-1\.5(-2025-12-16)?|chatgpt-image-latest)$/; // Make sends gpt-image-2.6-sunburst in their place (notice of 4 December 2026)
const LABEL = { createcompletion: 'Generate a completion', createmodelresponse: 'Generate a response', transformtexttostructureddata: 'Transform text to structured data', analyzeimages: 'Analyze images',
  messageassistantadvanced: 'Message an assistant', sendmessagetoassistant: 'Message an assistant', generateanaudio: 'Generate speech from text', createtranscription: 'Generate a transcription', createtranslation: 'Generate a translation',
  generateimage: 'Generate images', editimage: 'Edit images', simpletextprompt: 'Simple text prompt' };
const mapped = v => /\{\{/.test(String(v ?? '')), other = v => !(v == null || v === '' || Number(v) === 1);

function* modules(x) { // every module of a blueprint, also those behind a router or an error handler
  if (Array.isArray(x)) for (const v of x) yield* modules(v);
  else if (x && typeof x === 'object') { if (typeof x.module === 'string' && ('mapper' in x || 'parameters' in x || 'id' in x)) yield x; for (const v of Object.values(x)) yield* modules(v); }
}

function advice(kind, p, s, sent) {
  if (VOICE.test(s.name)) return ['No model is left for this module after that day. A new name in it does not help.'];
  if (/transcri|transla/.test(kind)) return [s.use ? `OpenAI recommends ${s.use}.` : 'Choose a newer model.'];
  if (/assistant/.test(kind)) return ['Make has removed this module, and OpenAI has ended the Assistants API. Build the step again with “Generate a response”.'];
  if (!/^(gpt|chatgpt|o\d)/.test(s.name) || /image|audio/.test(s.name)) return [s.use ? `OpenAI recommends ${s.use}.` : 'Choose a model that Make offers now.'];
  const luna = !s.use || s.use === 'gpt-6-luna' || /^(gpt-4|chatgpt|gpt-3)/.test(s.name), out = [`Model: choose ${luna ? 'gpt-6-luna' : s.use}.${/^ft:/.test(p.model) ? ' What you trained into the old model is not in it. Train again, or put your examples into the prompt.' : ''}`];
  if (!luna) return out;
  if (kind === 'createcompletion' || kind === 'createmodelresponse') {
    const kept = [other(p.temperature) && !mapped(p.temperature) && `the temperature of ${p.temperature}`, other(p.top_p) && !mapped(p.top_p) && `Top P ${p.top_p}`, p.tools?.length && kind === 'createcompletion' && 'the tools'].filter(Boolean);
    out.push(`Reasoning effort: choose None.${kept.length ? ` OpenAI takes ${kept.join(' and ')} only without reasoning.` : ''}`);
    const max = Number(p.max_tokens ?? p.max_output_tokens); if (max > 0) out.push(`Without None the model also reasons inside your limit of ${max.toLocaleString('en-GB')} tokens, and the answer can end early.`);
  }
  if (kind === 'analyzeimages' && (other(p.temperature) || other(p.top_p))) out.push('Set Temperature and Top P back to 1.');
  return out;
}

export function makeCheck(text, now = Date.now()) {
  const doc = JSON.parse(String(text).replace(/^\uFEFF/, '')), all = [...modules(doc)], items = [];
  for (const m of all) {
    const [app, kind = ''] = m.module.split(':'), p = m.mapper ?? {}, k = kind.toLowerCase(), it = { id: m.id, name: m.metadata?.designer?.name || null, module: m.module, label: LABEL[k] ?? kind };
    if (app === 'openai-gpt-3') {
      const model = p.model ?? m.parameters?.model;
      if (/assistant/.test(k)) { items.push({ ...it, model: model ?? null, state: 'off', set: advice(k, p, { name: '' }) }); continue; }
      if (model == null || model === '') continue;
      if (mapped(model)) { items.push({ ...it, model: String(model), state: 'mapped', set: ['The name comes from another module or a variable. Look at what stands there.'] }); continue; }
      if (IMAGES.test(model)) { items.push({ ...it, model, state: 'on', sent: 'gpt-image-2.6-sunburst', set: [] }); continue; }
      const sent = MOVED.get(model), s = openaiStatus(sent ?? model, now);
      items.push({ ...it, model, ...(sent && { sent }), state: s.state, date: s.date, use: s.use, set: s.state === 'off' || s.state === 'soon' ? advice(k, p, s, sent) : [] });
    } else { // a request written by hand, for instance in an HTTP module: Make shows no label there
      const raw = JSON.stringify({ ...p, ...m.parameters }); if (!/api\.openai\.com/.test(raw)) continue;
      for (const s of openaiIn(raw, now)) if (s.state !== 'on') items.push({ ...it, label: 'your own request to OpenAI', model: s.id, state: s.state, date: s.date, use: s.use, set: [`Write ${/^(gpt-4|chatgpt|gpt-3)/.test(s.name) ? 'gpt-6-luna' : s.use ?? 'a newer model'} in the request.`] });
    }
  }
  const rank = { off: 0, soon: 1, mapped: 2, unknown: 3, on: 4 };
  return { name: doc?.name ?? null, modules: all.length, items: items.sort((a, b) => rank[a.state] - rank[b.state]) };
}
export { day };
