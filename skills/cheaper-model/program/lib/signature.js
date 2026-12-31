// "Function call is missing a thought_signature in functionCall parts": what loses the signature, and the request repaired. No network, no clock.
// The rule, from Google's documentation (https://aistudio.google.com/docs/thought-signatures): since Gemini 3 the first function call of every step
// since the last real user message needs the signature it came with. gemini-2.5-flash and gemini-2.5-pro are answered by Gemini 3 models since 1 December 2026.
export const SKIP = 'skip_thought_signature_validator';
// Measured with tests/signature on 31 December 2026: the first release that sends the signature back. null = the newest one we tried does not either.
export const LIBS = [
  { name: 'google-genai', kind: 'pip', since: '1.48.0', only: 'when you stream a chat', less: 'Chats without streaming already kept it before.' },
  { name: 'google-generativeai', kind: 'pip', since: null, tried: '0.8.6', only: 'with transport="rest"', less: 'With its default transport it keeps the signature. Google no longer develops this package. The new one is `google-genai`.' },
  { name: 'langchain-google-genai', kind: 'pip', since: '3.1.0' },
  { name: 'agno', kind: 'pip', since: '2.3.1' },
  { name: 'strands-agents', kind: 'pip', since: '1.27.0' },
  { name: 'openai-agents', kind: 'pip', since: '0.6.5' },
  { name: 'pydantic-ai', also: 'pydantic-ai-slim', kind: 'pip', since: '2.57.0', only: 'with OpenAIChatModel and Google’s address', less: '`GoogleModel` already kept it in the oldest release we tried, 1.9.1.' },
  { name: 'litellm', kind: 'pip', since: '1.80.5', only: 'when you stream', less: 'Without streaming it already kept the signature before.' },
  { name: 'langchain-openai', kind: 'pip', since: null, tried: '1.8.11', only: 'with Google’s address', use: '`ChatGoogleGenerativeAI` from `langchain-google-genai`' },
  { name: 'autogen-ext', kind: 'pip', since: null, tried: '0.7.5', only: 'with OpenAIChatCompletionClient' },
  { name: '@langchain/google-genai', kind: 'npm', since: '1.0.3' },
  { name: '@langchain/openai', kind: 'npm', since: null, tried: '1.9.1', only: 'with Google’s address', use: '`ChatGoogleGenerativeAI` from `@langchain/google-genai`' },
  { name: '@ai-sdk/openai-compatible', kind: 'npm', since: '2.0.7', only: 'with Google’s address' },
  { name: '@google/generative-ai', kind: 'npm', since: null, tried: '0.24.1', only: 'when you stream a chat', less: 'Chats without streaming keep it. Google no longer develops this package. The new one is `@google/genai`.' },
];
const num = v => v.split('.').map(Number), before = (a, b) => { const x = num(a), y = num(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); return false; };
const esc = s => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
// Versions in requirements.txt, package.json, lock files, pip freeze, npm ls.
export function packagesIn(text) {
  const found = [];
  for (const l of LIBS) for (const n of [l.name, l.also].filter(Boolean)) {
    const m = new RegExp(`(?:^|[\\s"'${l.kind === 'npm' ? '/' : ''}])${esc(n)}(?:\\[[^\\]\\n]*\\])?(?:["']?\\s*(?:[:=<>~!^@]|\\s|version|["'{])){1,12}v?(\\d+(?:\\.\\d+){1,2})`, 'm').exec(text); if (!m) continue;
    const loose = /[\^~]|>=|>/.test(m[0]), old = l.since === null || before(m[1], l.since);
    if (!found.some(f => f.name === l.name)) found.push({ ...l, name: n, version: m[1], loose, old });
  }
  return found;
}
const call = p => p?.functionCall || p?.function_call, reply = p => p?.functionResponse || p?.function_response, sig = p => p?.thoughtSignature || p?.thought_signature;
// The steps of the current turn: [{ at, calls: [{ name, signed }] }] for a generateContent body or a Chat Completions body.
export function stepsOf(b) {
  const out = [];
  if (Array.isArray(b?.contents)) {
    let from = -1; b.contents.forEach((c, i) => { if (c?.role !== 'model' && (c?.parts ?? []).some(p => !reply(p))) from = i; });
    b.contents.forEach((c, i) => { if (i <= from || c?.role !== 'model') return; const calls = (c.parts ?? []).filter(call).map(p => ({ name: call(p).name, signed: !!sig(p) })); if (!calls.length) return; if (out.length && b.contents[i - 1].role === 'model' && out.at(-1).end === i - 1) { out.at(-1).calls.push(...calls); out.at(-1).end = i; } else out.push({ at: i, end: i, calls }); });
  } else if (Array.isArray(b?.messages)) {
    const from = b.messages.map(m => m?.role).lastIndexOf('user');
    b.messages.forEach((m, i) => { if (i > from && m?.tool_calls?.length) out.push({ at: i, end: i, calls: m.tool_calls.map(c => ({ name: c.function?.name, signed: !!c.extra_content?.google?.thought_signature })) }); });
  }
  return out;
}
// The same request with Google's placeholder where the signature is missing. The real signature is better.
export function repair(body) {
  const b = JSON.parse(JSON.stringify(body));
  for (const s of stepsOf(b)) { if (s.calls[0].signed) continue; if (b.contents) { const p = b.contents[s.at].parts.find(call); p[p.function_call ? 'thought_signature' : 'thoughtSignature'] = SKIP; } else { const c = b.messages[s.at].tool_calls[0]; c.extra_content = { ...c.extra_content, google: { ...c.extra_content?.google, thought_signature: SKIP } }; } }
  return b;
}
// An n8n workflow: AI Agents with a Gemini model. In n8n 1 an agent of version 3 drops the signature; LangChain then adds a placeholder, but only for names with gemini-3 in them.
export function agentsIn(w) {
  const nodes = w.nodes ?? [], links = w.connections ?? {}, into = (type, agent) => nodes.filter(n => (links[n.name]?.[type] ?? []).flat().some(c => c?.node === agent.name));
  return nodes.filter(n => n.type === '@n8n/n8n-nodes-langchain.agent').flatMap(a => {
    const m = into('ai_languageModel', a).find(n => /lmChatGoogleGemini$/.test(n.type)); if (!m) return [];
    const named = m.parameters?.modelName, model = String((typeof named === 'object' ? named?.value : named) ?? ((m.typeVersion ?? 1) < 1.1 ? 'gemini-2.5-flash' : 'gemini-3-flash-preview')).replace(/^models\//, ''), version = a.typeVersion ?? 1, tools = into('ai_tool', a).length;
    return [{ agent: a.name, version, node: m.name, model, tools, risk: tools > 0 && version >= 3 && version < 3.1 && !model.includes('gemini-3'), use: /^gemini-2\.5-flash$/.test(model) ? 'gemini-3.5-flash-lite' : 'gemini-3.8-flash' }];
  });
}
const HINTS = [
  { need: /from_function_call\s*\(/, re: /\bfrom_function_call\s*\(/, say: '`Part.from_function_call` takes a name and arguments, no signature. Append the whole `content` of the answer to the history.' },
  { need: /generativelanguage\.googleapis\.com[^\s"'`]*openai/, re: /\bChatOpenAI\s*\(/, say: '`ChatOpenAI` never sends the signature back, in Python or in JavaScript. Use `ChatGoogleGenerativeAI`.' },
  { need: /functionCall|function_call/, re: /["'`]?functionCall["'`]?\s*:\s*\{|["']function_call["']\s*:\s*\{|function_call\s*=\s*\w*\.?FunctionCall\(/, say: 'This line builds the function call again. The signature stands next to it in the same part, so copy the whole part of the answer.' },
  { need: /generativelanguage\.googleapis\.com[^\s"'`]*openai/, re: /["'`]?tool_calls["'`]?\s*[:=]\s*\[/, say: 'This line builds `tool_calls` again. The signature is in `extra_content` of the first call, so copy that too, or append the whole message.' },
];
const KEPT = /thought_?signature|extra_content/i, TYPE = /\b(string|number|boolean|unknown|any|Record<|z\.object|interface|type\s+\w+\s*=)/;
// The lines of a file that build a function call again and drop its signature. A file that speaks of the signature is left alone.
export function lost(text) {
  if (KEPT.test(text)) return [];
  const rows = text.split('\n');
  return HINTS.flatMap(h => (h.need.test(text) ? rows.flatMap((l, i) => (h.re.test(l) && !/^\s*(#|\/\/|\*)/.test(l) && !TYPE.test(l + (rows[i + 1] ?? '')) ? [{ line: i + 1, say: h.say }] : [])).slice(0, 5) : []));
}
// What people paste: a request as JSON, a list of packages, an n8n workflow, or code.
export function signatureCheck(text) {
  const src = String(text ?? ''); let json; try { json = JSON.parse(src); } catch { /* no JSON */ }
  if (Array.isArray(json)) json = json.every(c => c?.parts) && json.length ? { contents: json } : json.some(m => m?.role) ? { messages: json } : json;
  if (json?.nodes) return { kind: 'n8n', agents: agentsIn(json) };
  if (json?.contents || json?.messages) { const steps = stepsOf(json), bare = steps.filter(s => !s.calls[0].signed); return { kind: 'request', steps, bare, moved: bare.some(s => s.calls.some(c => c.signed)), split: bare.length > 0 && steps[0].calls[0].signed && steps.length > 1, ...(bare.length && { body: repair(json) }) }; }
  const packages = packagesIn(src); if (packages.length) return { kind: 'packages', packages };
  if (/functionCall|function_call|tool_calls|genai|generativelanguage|gemini/i.test(src)) return { kind: 'code', kept: KEPT.test(src), look: lost(src) };
  return { kind: 'unknown' };
}
