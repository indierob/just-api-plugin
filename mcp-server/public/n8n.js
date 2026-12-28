// Reads an n8n workflow (a file, or nodes copied in the editor) and returns it with every OpenAI model that ends replaced, so that it runs with GPT-6 Luna.
// What n8n sends was measured with n8n 1.123.112, 2.50.20 and 3.8.0: tests/n8n in our repository, results on /n8n-gpt-4o-shutdown .
import { baseOf, day, openaiIn, openaiStatus, toLuna } from './openai-models.js';
const NEW = 'gpt-6-luna', lit = v => (typeof v === 'string' && v.startsWith('=') && !v.includes('{{') ? v.slice(1).trim() : v), value = v => lit(v && typeof v === 'object' ? v.value : v), json = s => { if (s && typeof s === 'object') return s; try { const j = JSON.parse(s); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; } };
const plain = m => /^(gpt-[34]|chatgpt)/.test(baseOf(m)); // these models never reasoned
export const DEFAULTS = 'n8n then takes its own default: `gpt-4o-mini` or `gpt-4.1-mini` up to n8n 2.4, `gpt-5-mini` from 2.5 to 3.5.4, `gpt-6.1-terra` since 3.5.5.';

// The old kinds of agents send the stop word "Observation:", which GPT-6 Luna refuses. The Tools Agent does not need it. Version 1.7 still takes the older chat model node.
function toTools(a, kind) {
  const p = (a.parameters ??= {}), v = +a.typeVersion || 1, lost = Object.keys(p.options ?? {}).filter(k => !/^(systemMessage|maxIterations|returnIntermediateSteps)$/.test(k));
  if (v < 1.3) { p.text ??= v < 1.1 ? '={{ $json.input }}' : v < 1.2 ? '={{ $json.chat_input }}' : '={{ $json.chatInput }}'; p.promptType = 'define'; }
  if (v < 1.7) a.typeVersion = 1.7;
  p.agent = 'toolsAgent'; for (const k of lost) delete p.options[k];
  return `The node “${a.name}” was a ${kind === 'reActAgent' ? 'ReAct' : 'Conversational'} Agent and is now a Tools Agent, because GPT-6 Luna refuses the stop word that the old kind sends.${lost.length ? ` Not taken over: ${lost.map(k => `\`${k}\``).join(', ')}.` : ''} The agent works in another way now, so try it.`;
}

// older: for n8n before 2.34, which has no Extra Body. Then the nodes move to their newer versions, which use the Responses API.
// GPT-6 takes a temperature and a Top P of 1 also while it reasons, and nothing else (measured against the real API: comet.com/site/blog/gpt-4o-retirement-what-breaks).
const tuned = o => [o.temperature, o.topP].some(v => v != null && v !== 1) || [o.frequencyPenalty, o.presencePenalty, o.frequency_penalty, o.presence_penalty].some(v => v != null && v !== 0);
export function n8nFix(input, now, { older = false } = {}) {
  const src = typeof input === 'string' ? json(input) : input;
  if (!Array.isArray(src?.nodes) || !src.nodes.some(n => typeof n?.type === 'string')) return null;
  const doc = structuredClone(src), found = [], links = Object.values(doc.connections ?? {}).flatMap(c => ['ai_tool', 'ai_outputParser'].flatMap(k => c?.[k] ?? []).flat()).filter(Boolean);
  const tooled = new Set(links.map(l => l.node)), byName = new Map(doc.nodes.map(n => [n?.name, n]));
  // Which kind of agent is it? Up to version 1.5 the default was the conversational one, which describes its tools in the text and sends a stop word. The others send real tools.
  const kind = n => (!/\.agent(Tool)?$/.test(n?.type ?? '') ? null : n.typeVersion >= 2 ? 'toolsAgent' : n.parameters?.agent ?? (n.typeVersion >= 1.6 ? 'toolsAgent' : 'conversationalAgent'));
  const users = name => (doc.connections?.[name]?.ai_languageModel ?? []).flat().filter(Boolean).map(l => byName.get(l.node)).filter(Boolean);
  const uses = name => users(name).some(a => tooled.has(a.name) && /^(tools|openAiFunctions)Agent$/.test(kind(a)));
  const stoppers = name => users(name).filter(a => kind(a) && !/^(tools|openAiFunctions)Agent$/.test(kind(a)));
  for (const n of doc.nodes) {
    if (typeof n?.type !== 'string') continue;
    const p = (n.parameters ??= {}), type = n.type.split('.').pop(), v = +(Array.isArray(n.typeVersion) ? n.typeVersion.at(-1) : n.typeVersion) || 1, say = [], row = { name: n.name ?? type, type, version: v, say };
    const name = field => { // puts the new model into the field, in the shape that this version of the node has
      const was = p[field]; if (was && typeof was === 'object') { p[field] = { ...was, value: NEW }; if ('cachedResultName' in was) p[field].cachedResultName = NEW; if ('cachedResultUrl' in was) delete p[field].cachedResultUrl; }
      else p[field] = field === 'modelId' || (type === 'lmChatOpenAi' && v >= 1.2) ? { __rl: true, mode: 'id', value: NEW } : NEW;
      say.unshift(row.was ? `Model: \`${row.was}\` is now \`${NEW}\`.` : `Model: \`${NEW}\`. The file named none. ${DEFAULTS}`);
    };
    const drop = (keys, why) => { const o = p.options ?? {}, gone = keys.filter(k => k in o); for (const k of gone) delete o[k]; if (gone.length) say.push(`${gone.map(k => `\`${k}\``).join(' and ')} removed: ${why}`); };
    const late = m => { const s = openaiStatus(m, now); Object.assign(row, { was: m, state: s.state, date: s.date, use: s.use }); return s.state === 'off' || s.state === 'soon'; };
    const hand = text => { row.hand = true; say.push(text); found.push(row); }, done = () => { row.fixed = true; found.push(row); };

    if (type === 'lmChatOpenAi') {
      const o = (p.options ??= {}), m = value(p.model);
      if (o.baseURL && !/^https:\/\/api\.openai\.com/.test(o.baseURL)) continue;
      if (typeof m === 'string' && m.startsWith('=')) { hand('The model comes from an expression. Look at the node that sets it.'); continue; }
      if (typeof m === 'string' && m.includes('/')) continue;
      const chat = !(v >= 1.3) || p.responsesApiEnabled === false, tools = uses(n.name), old = stoppers(n.name), ends = m ? late(m) : true;
      if (!m) row.state = 'none';
      if (!ends) { // a model that stays. With tools or stop words, the older nodes still fail with GPT-6
        const body = json(o.extraBody);
        if (!(chat && tools && /^gpt-6(\.1)?-(luna|terra)/.test(m) && !(/luna/.test(m) && body?.reasoning_effort === 'none')) && !(old.length && /^gpt-6-luna/.test(m))) continue;
        row.refused = true;
      }
      if ((chat && tools) || old.length || tuned(o) || (chat && o.maxTokens > 0)) row.stops = true; // the new name alone is refused
      if (old.some(a => !/^(conversational|reAct)Agent$/.test(kind(a)))) { hand('This kind of agent sends a stop word, which GPT-6 Luna refuses. Build the step again with a Tools Agent.'); continue; }
      if (ends || /terra/.test(m)) name('model');
      if (/terra/.test(m ?? '') && !ends) say.push('GPT-6.1 Terra takes tools only through the Responses API, which this older node does not use.');
      for (const a of old) say.push(toTools(a, kind(a)));
      drop(['frequencyPenalty', 'presencePenalty'], 'reasoning models do not allow it.');
      if (older) {
        if (chat && (tools || old.length)) { n.typeVersion = 1.3; delete p.responsesApiEnabled; p.model = { __rl: true, mode: 'id', value: value(p.model) }; say.push('Node version 1.3, which uses the Responses API. There, tools and reasoning go together.'); }
        drop(['temperature', 'topP'], 'not allowed while GPT-6 reasons, and n8n before 2.34 cannot switch the reasoning off.');
        if (n.typeVersion !== 1.3) drop(['maxTokens'], 'this node still uses the old name of the limit, which GPT-6 refuses.');
      } else if (!m || plain(m) || (chat && (tools || old.length))) {
        const body = json(o.extraBody) ?? {}; delete o.reasoningEffort;
        if (chat) body.reasoning_effort = 'none'; else body.reasoning = { ...body.reasoning, effort: 'none' };
        if (chat && o.maxTokens > 0) { body.max_completion_tokens = o.maxTokens; say.push('`maxTokens` moved into Extra Body as `max_completion_tokens`, because GPT-6 refuses the old name.'); }
        if (chat) delete o.maxTokens;
        o.extraBody = JSON.stringify(body);
        say.push(`Extra Body: \`${o.extraBody}\`. ${plain(m ?? 'gpt-4o-mini') ? 'The old model did not reason either.' : 'This changes the answers: the old model reasoned.'}${chat && (tools || old.length) ? ' Without it, OpenAI refuses the tools of your agent.' : 'temperature' in o || 'topP' in o ? ' Without it, OpenAI refuses the temperature.' : ''}`);
        row.extra = true;
      } else { drop(['temperature', 'topP'], 'not allowed while GPT-6 reasons.'); if (chat && o.maxTokens > 0) { o.extraBody = JSON.stringify({ ...json(o.extraBody), max_completion_tokens: o.maxTokens }); delete o.maxTokens; row.extra = true; say.push('`maxTokens` moved into Extra Body as `max_completion_tokens`, because GPT-6 refuses the old name.'); } }
      if (older || !chat) for (const a of users(n.name)) if (a.typeVersion >= 2 && a.typeVersion < 3) { say.push(`The node “${a.name}” is now version 3, because version ${a.typeVersion} does not take the newer model node.`); a.typeVersion = 3; }
      done();
    } else if (type === 'openAi' && /langchain/.test(n.type)) {
      const resource = p.resource ?? 'text';
      if (resource === 'assistant') { hand('OpenAI switched the Assistants API off on 26 August 2026. Build this step again with an AI Agent node.'); continue; }
      const field = resource === 'text' ? 'modelId' : p.modelId ? 'modelId' : 'model', m = value(p[field]);
      if (typeof m !== 'string' || !m) continue;
      if (m.startsWith('=')) { hand('The model comes from an expression. Look at the node that sets it.'); continue; }
      if (!late(m)) continue;
      if (row.use !== undefined && resource !== 'text') { hand(row.use ? `OpenAI recommends \`${row.use}\` instead.` : 'OpenAI names no replacement.'); continue; }
      if (v < 2 && tooled.has(n.name)) { row.stops = true; hand('This older node cannot switch the reasoning off, and OpenAI refuses its tools then. Add a new OpenAI node, or an AI Agent, and connect the tools to that.'); continue; }
      if (tuned(p.options ?? {})) row.stops = true;
      name('modelId'); drop(['frequency_penalty', 'presence_penalty'], 'reasoning models do not allow it.'); drop(['temperature', 'topP'], 'not allowed while GPT-6 reasons, and this node cannot switch the reasoning off.'); done();
    } else if (n.type === 'n8n-nodes-base.openAi') {
      if (p.resource !== 'chat') { if (p.resource !== 'image' || (p.model && late(p.model))) hand('This is n8n’s first OpenAI node, with a kind of request that OpenAI has retired. Replace it with the OpenAI node of the AI section.'); continue; }
      const field = p.chatModel !== undefined ? 'chatModel' : 'model', m = value(p[field]);
      if (typeof m === 'string' && m.startsWith('=')) { hand('The model comes from an expression. Look at the node that sets it.'); continue; }
      if (m ? !late(m) : false) continue;
      if (!m) row.state = 'none';
      if (tuned(p.options ?? {}) || p.options?.maxTokens > 0) row.stops = true;
      name(field); if (!m) say[0] = `Model: \`${NEW}\`. The file named none, and the default of this node is \`gpt-3.5-turbo\`, which OpenAI switched off on 23 October 2026.`;
      drop(['frequencyPenalty', 'presencePenalty'], 'reasoning models do not allow it.'); drop(['temperature', 'topP'], 'not allowed while GPT-6 reasons.'); drop(['maxTokens'], 'this node still uses the old name of the limit, which GPT-6 refuses.');
      say.push('n8n 3.0 no longer has this node. Replace it with the OpenAI node of the AI section before you upgrade.'); done();
    } else if (type === 'lmOpenAi' || type === 'openAiAssistant') hand(type === 'lmOpenAi' ? 'The OpenAI Model node uses an old kind of request, and n8n 3.0 no longer has it. Replace it with the OpenAI Chat Model node.' : 'OpenAI switched the Assistants API off on 26 August 2026, and n8n 3.0 no longer has this node. Use an AI Agent node.');
    else if (/^httpRequest/.test(type) && /api\.openai\.com/.test(JSON.stringify(p.url ?? ''))) {
      const old = openaiIn(JSON.stringify(p), now).filter(m => m.state === 'off' || m.state === 'soon'); if (!old.length) continue;
      late(old[0].id); const field = ['jsonBody', 'body'].find(k => typeof p[k] === 'string' && !p[k].startsWith('=') && typeof json(p[k])?.model === 'string');
      if (field && row.use === NEW) { const r = toLuna(json(p[field])); p[field] = JSON.stringify(r.body, null, 2); say.push(...r.changes, ...r.notes); done(); }
      else hand('A request that you wrote yourself. Change the model there, and look at `temperature` and `max_tokens`: GPT-6 refuses the first while it reasons, and the second always (`max_completion_tokens` is the new name).');
    }
  }
  return { doc, found, fixed: found.filter(r => r.fixed), hand: found.filter(r => r.hand) };
}
export const when = r => (r.refused ? 'refused today' : r.state === 'none' ? 'no model in the file' : r.date ? `${r.state === 'off' ? 'off since' : 'stops on'} ${day(r.date)}` : 'please check');
