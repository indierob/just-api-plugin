// For a platform, a proxy or an app store: your customers' code names an OpenAI model that OpenAI has switched off, and you cannot change that code.
// Put this one function in front of the call to OpenAI. The answer has the same form as before, so the customers' code goes on working.
//   const body = currentModel(req.body);                  // then send body to OpenAI as you do now
//   const body = currentModel(req.body, { model: 'gpt-4o-mini' });   // the second value is your own default for requests without a model
// It changes only requests for a model on the lists below. From https://just-api.ai/gpt-4o-gpt-4-1-shutdown#platform. Free to use and to change.
// Dates and replacements: https://developers.openai.com/api/docs/deprecations, read on 28 December 2026.

// Models that did not reason. OpenAI recommends gpt-6-luna for GPT-4o and GPT-4.1.
const QUICK = /^(gpt-3\.5-turbo|gpt-4|gpt-4-turbo|gpt-4o|gpt-4o-mini|chatgpt-4o-latest|gpt-4\.1|gpt-4\.1-mini|gpt-4\.1-nano)(-\d{4}(-\d{2}-\d{2})?|-preview|-\d{4}-preview)?$/;
// Models that reason, with OpenAI's replacement. gpt-5.1 and gpt-5.4-nano end on 1 April 2027.
const THINKS = { 'gpt-5': 'gpt-6.2-sol', 'gpt-5.1': 'gpt-6.2-sol', o3: 'gpt-6.2-sol', o1: 'gpt-5.6-sol', 'o3-mini': 'gpt-5.6-sol', 'o4-mini': 'gpt-5.6-terra', 'gpt-5-mini': 'gpt-6.1-terra', 'gpt-5-nano': 'gpt-6-luna', 'gpt-5.4-nano': 'gpt-6-luna' };

export function currentModel(request, defaults = {}) {
  const b = structuredClone(request);
  if (!b.model && defaults.model) b.model = defaults.model;
  const name = String(b.model ?? ''), base = name.replace(/-\d{4}-\d{2}-\d{2}$/, ''), quick = QUICK.test(name);
  if (!quick && !Object.hasOwn(THINKS, base)) return request.model ? request : b;
  const chat = Array.isArray(b.messages), tools = !!(b.tools?.length || b.functions?.length);

  // Of the replacements, only gpt-6-luna takes tools in Chat Completions, and only when it does not reason.
  b.model = quick || (chat && tools) ? 'gpt-6-luna' : THINKS[base];
  let effort = quick || (chat && tools) ? 'none' : chat ? b.reasoning_effort : b.reasoning?.effort;
  if (effort === 'minimal') effort = 'low';
  if (effort === 'none' && b.model !== 'gpt-6-luna') effort = 'low'; // gpt-6.2-sol has no "none", and these models reasoned before
  if (effort) { if (chat) b.reasoning_effort = effort; else b.reasoning = { ...b.reasoning, effort }; }

  // What the new models refuse.
  if (effort !== 'none') for (const k of ['temperature', 'top_p', 'logprobs', 'top_logprobs']) delete b[k];
  for (const k of ['presence_penalty', 'frequency_penalty']) delete b[k];
  if (chat) {
    if ('max_tokens' in b) { b.max_completion_tokens ??= b.max_tokens; delete b.max_tokens; }
    if (b.n === 1) delete b.n;
    delete b.stop;
  }
  if ('prompt_cache_retention' in b) { delete b.prompt_cache_retention; b.prompt_cache_options = { ...b.prompt_cache_options, ttl: '30m' }; }
  return b;
}
