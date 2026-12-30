// A file exported from Make, Zapier, Flowise or Dify: which steps need another OpenAI model, in one form for all four. n8n has its own reader in n8n.js.
import { day } from './openai-models.js';
import { makeCheck } from './make-scenario.js';
import { zapExport } from './zapier-check.js';
import { flowCheck } from './flowise-flow.js';
import { difyCheck, FIRST } from './dify-app.js';

const SITE = 'https://just-api.ai/', plain = t => t.replace(/`/g, '');
const WORD = { off: 'switched off', soon: 'will be switched off', on: 'served', mapped: 'chosen while it runs', look: 'please check', unknown: 'not in our list' };
const step = (name, i, todo) => ({ name, model: i.model ?? undefined, state: WORD[i.state], last_day: i.date, do: todo.length ? todo.map(plain) : undefined });
const OTHER = { stays: r => ['served', []], unknown: r => ['not in our list', ['If it is an old model, it is probably off. Choose another.']], elsewhere: r => ['not from OpenAI', [`It comes from ${r.provider}. Ask there how long it stays.`]],
  azure: () => ['on Azure', [`Azure has its own dates: ${SITE}azure-gpt-4o-retirement`]], openrouter: () => ['over OpenRouter', [`OpenRouter has its own dates: ${SITE}openrouter-model-not-found`]] };
const other = r => { const [state, todo] = OTHER[r.kind](r); return { name: r.step, model: r.model, state, do: todo.length ? todo : undefined }; };

function json(text) { try { return JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch { return null; } }
const some = (x, f, depth = 0) => depth < 7 && !!x && typeof x === 'object' && (f(x) || Object.values(x).some(v => some(v, f, depth + 1)));
/** Whose export this is: 'make', 'zapier', 'flowise', 'dify' or null. */
export function whose(text) {
  if (/^kind: *['"]?app\b/m.test(text)) return 'dify';
  const doc = json(text); if (!doc || typeof doc !== 'object') return null;
  if (some(doc, x => Array.isArray(x.flow) && x.flow.some(m => typeof m?.module === 'string'))) return 'make';
  if (some(doc, x => typeof x.selected_api === 'string')) return 'zapier';
  if (typeof doc.flowData === 'string' || (Array.isArray(doc.nodes) && doc.nodes.some(n => n?.data?.inputs))) return 'flowise';
  return null;
}

/** platformFile(text) -> null or { platform, steps, only_you, repaired, format, next, page } */
export function platformFile(text, now = Date.now()) {
  const from = whose(text);
  if (from === 'make') {
    const r = makeCheck(text, now);
    return { platform: 'Make', steps: r.items.map(i => step(`Module ${i.id}${i.name ? ` (${i.name})` : ''}: ${i.label}`, i, i.set)), next: 'Change these fields in Make and save the scenario. Then run it once and look at the result: an answer without an error can still be a wrong one.', page: SITE + 'make-gpt-4o-shutdown' };
  }
  if (from === 'zapier') {
    const r = zapExport(text, now);
    return { platform: 'Zapier', steps: r.items.map(i => step(`${i.zap ? `${i.zap}, ` : ''}step ${i.id}${i.name ? ` (${i.name})` : ''}: ${i.step}`, i, i.set)), next: 'Change these fields in Zapier, test the step and publish the Zap.', page: SITE + 'zapier-gpt-4o-shutdown' };
  }
  if (from === 'flowise') {
    const r = flowCheck(String(text).replace(/^\uFEFF/, ''), now); if (r.error) return null;
    return { platform: 'Flowise', steps: r.rows.map(x => (x.kind === 'changed' ? { ...step(x.step, x, [`The repaired file asks for ${x.to}.`, ...(x.penalties ? ['This step sets a penalty. Empty it if OpenAI refuses the call.'] : [])]), repaired: true } : x.kind === 'hand' ? step(x.step, x, [x.say]) : other(x))),
      repaired: r.changed ? JSON.parse(r.text) : undefined, next: r.changed ? 'Load the repaired file into a new, empty flow and choose the OpenAI key again in every step, because Flowise does not export it. Ask both flows the same questions before you replace the old one.' : undefined, page: SITE + 'flowise-gpt-4o-shutdown' };
  }
  if (from === 'dify') {
    const r = difyCheck(text, now); if (r.error) return null;
    return { platform: 'Dify', steps: r.rows.map(x => (x.kind === 'changed' ? { ...step(x.step, x, [`The repaired file asks for ${x.to}.`, ...(x.json ? ['This step answers in JSON mode, which Dify does not offer for the new model. Switch on Structured output in this step.'] : [])]), repaired: true } : other(x))),
      only_you: [...(r.changed && (r.old || !r.plugin) ? [`Update the OpenAI plugin first. ${r.plugin ? `The file names version ${r.plugin}. ` : ''}GPT-6 is in ${FIRST} and later.`] : []), ...r.left.map(l => `Line ${l.line} also names ${l.model}. We did not change it.`), ...(r.voice ? [`The app reads its answers aloud. OpenAI’s voices end on ${day('2027-01-06')}: ${SITE}openai-tts-shutdown`] : [])],
      repaired: r.changed ? r.text : undefined, next: r.changed ? 'Import the repaired file as a second app. Ask both the same questions before you replace the old one.' : undefined, page: SITE + 'dify-gpt-4o-shutdown' };
  }
  return null;
}
