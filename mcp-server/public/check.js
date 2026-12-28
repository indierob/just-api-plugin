// Reads an OpenAPI or Swagger document and finds the GET calls that return a list
// without telling the caller whether the list can be cut short.
// The same file runs in the browser on /check and in Node for the study.

const PAGE_PARAM = /(^|[^a-z])(number_of_\w+|page|paging|pagination|offset|skip|cursor|limit|per_?page|page_?size|page_?token|page_?number|next_?token|continuation|marker|starting_after|ending_before|start_?index|max_?results|max_?items|max_?records|row_?count|rows|first|last|after|before|count|size|start|take|top|num|from|range)([^a-z]|$)/i;
const NOT_PAGE = /(^|_)(date|time|timestamp|_at|_on|lat|latitude|lng|lon|longitude|price|amount|age|year|month|day|hour|zone|currency|address|country|state|city|name|type|id|status|platforms_count|before_at)$/i;
const PAGE_TEXT = /\b(pages?|paged|paging|paginat\w*|page_?(size|num|number)|offset|cursor|per[ _-]?page|next[ _-]?(page|token|link|url)|limited to|up to \d+|at most \d+|max(imum)?( of)? \d+|first \d+|(most recent|last|latest) \d+|truncat\w*)\b/i;
const FULL_TEXT = /\b(all|every|complete|full|entire) (of )?(the |your |available |existing |known |active )*[\w-]+/i;
const MORE_FIELD = /^(has_?more|has_?next(_?page)?|next|next_?(page|token|link|url|cursor|offset)(_?(token|url|uri|link))?|previous|prev|cursor|page|paging|pagination|page_?(info|size|count|number|token)|per_?page|total|total_?(count|items|results|pages|records|elements|size|hits|rows)|count|offset|limit|links?|_links|@odata\.nextlink|nextrecordsurl|is_?truncated|last_?page|current_?page|num_?(results|items|pages|found)|result_?(count|info)|marker|next_?marker|continuation_?token)$/i;
const MORE_HEADER = /^(link|.*(total|page|next|count|range|cursor|offset|limit(?!.*(rate|remaining|reset))).*)$/i;
const RATE = /rate|retry|quota|timeout/i;

const snake = s => String(s).replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[$.\[\]-]+/g, '_').toLowerCase();

export function resolve(doc, node, seen = 0) {
  while (node && typeof node === 'object' && typeof node.$ref === 'string' && seen++ < 20) {
    if (!node.$ref.startsWith('#/')) return {};
    let t = doc;
    for (const p of node.$ref.slice(2).split('/')) {
      let k = p.replace(/~1/g, '/').replace(/~0/g, '~');
      if (t && !(k in Object(t))) { try { k = decodeURIComponent(k); } catch {} }
      t = t == null ? undefined : t[k];
    }
    node = t;
  }
  return node && typeof node === 'object' ? node : {};
}

// Properties of a schema, with allOf merged in and the first oneOf/anyOf branch taken.
function shape(doc, schema, depth = 0) {
  const s = resolve(doc, schema);
  const out = { type: [].concat(s.type || []).filter(t => t !== 'null')[0], items: s.items, props: { ...(s.properties || {}) }, text: [s.title, s.description].filter(Boolean).join(' '), max: s.maxItems };
  if (depth < 6) {
    const parts = [...(s.allOf || [])];
    const alt = s.oneOf || s.anyOf;
    if (alt && !s.properties && !s.items) { const pick = alt.map(a => resolve(doc, a)).find(a => a.type !== 'null'); if (pick) parts.push(pick); }
    for (const p of parts) {
      const x = shape(doc, p, depth + 1);
      out.type ||= x.type; out.items ||= x.items; out.max ??= x.max;
      out.props = { ...x.props, ...out.props };
      out.text += ' ' + x.text;
    }
  }
  if (!out.type) out.type = out.items ? 'array' : Object.keys(out.props).length ? 'object' : undefined;
  return out;
}

const isRecord = (doc, items) => { const x = shape(doc, items); return x.type === 'object' && Object.keys(x.props).length > 0; };

// The list of records an answer carries: the body itself, or one array of objects one or two levels down.
export function listIn(doc, schema) {
  const s = shape(doc, schema);
  if (s.type === 'array') return isRecord(doc, s.items) ? { field: '', max: s.max, siblings: [], text: s.text } : null;
  if (s.type !== 'object') return null;
  const find = (props, prefix) => Object.entries(props).map(([k, v]) => ({ k, x: shape(doc, v) })).filter(({ k, x }) => !/^(errors?|messages?|warnings?|notices?|_?links?|validation_?errors)$/i.test(snake(k)) && x.type === 'array' && isRecord(doc, x.items)).map(({ k, x }) => ({ field: prefix + k, max: x.max, text: x.text }));
  const names = Object.keys(s.props);
  // An envelope is a small object around the records. A record that happens to own a sub-list is not a list call.
  const own = find(s.props, '');
  const plain = names.filter(n => !MORE_FIELD.test(snake(n)) && !/^(object|kind|status|success|ok|errors?|error_.*|messages?|code|meta|metadata|warnings?|request_?id|timestamp|etag|self|href|type|@.*|debug|version|result|response|info|summary|included|uri|url)$/i.test(snake(n)));
  if (own.length === 1 && plain.length <= 1) return { ...own[0], siblings: names, text: s.text + ' ' + own[0].text };
  if (!own.length) for (const n of names) {
    const inner = shape(doc, s.props[n]);
    if (inner.type !== 'object' || plain.length > 1) continue;
    const deep = find(inner.props, n + '.');
    const rest = Object.keys(inner.props).filter(k => !MORE_FIELD.test(snake(k)));
    if (deep.length === 1 && rest.length <= 1) return { ...deep[0], siblings: [...names, ...Object.keys(inner.props)], text: s.text + ' ' + inner.text + ' ' + deep[0].text };
  }
  return null;
}

const PAGE_WORDS = /\b(page|paginat\w*|cursor|offset|maximum number|max(imum)? (results|items|records|entries)|number of (\w+ )?(results|items|records|entries|rows|objects) to)\b/i;
function isPaging(p) {
  const n = snake(p.name), date = /^date/.test((p.schema || p).format || '');
  return !RATE.test(n) && ((!date && !NOT_PAGE.test(n) && PAGE_PARAM.test(n)) || PAGE_WORDS.test(p.description || ''));
}

export function checkSpec(doc) {
  const lists = [];
  let gets = 0, operations = 0, undescribed = 0;
  for (const [path, item0] of Object.entries(doc.paths || {})) {
    const item = resolve(doc, item0);
    for (const m of ['get', 'post', 'put', 'patch', 'delete']) if (item[m]) operations++;
    const op = item.get;
    if (!op) continue;
    gets++;
    const code = Object.keys(op.responses || {}).filter(c => /^2/.test(c)).sort()[0] ?? ('default' in (op.responses || {}) ? 'default' : undefined);
    if (code === undefined) { undescribed++; continue; }
    const res = resolve(doc, op.responses[code]);
    const media = res.content || {};
    const schema = res.schema || (media['application/json'] || Object.entries(media).find(([k]) => /json/i.test(k))?.[1] || {}).schema;
    if (!schema) { if (!/^(204|205|3)/.test(code)) undescribed++; continue; }
    const list = listIn(doc, schema);
    if (!list) continue;
    // GET /orders/{id} that answers with an array is a lookup unless its text says otherwise.
    if (/\}\/?$/.test(path) && !/\b(lists?|all|search|find|every)\b/i.test([op.summary, op.description, op.operationId && snake(op.operationId).replace(/_/g, ' ')].filter(Boolean).join(' '))) continue;
    const params = [...(item.parameters || []), ...(op.parameters || [])].map(p => resolve(doc, p)).filter(p => p.name);
    const inputs = params.filter(p => p.in === 'query' || p.in === 'header');
    const paging = inputs.filter(isPaging);
    const byIds = params.some(p => /(^|_)(ids|keys|codes|symbols|slugs)$/i.test(snake(p.name)) && (p.required || inputs.length === 1));
    const opText = [op.summary, op.description, res.description, list.text].filter(Boolean).join(' ');
    const fields = list.siblings.filter(n => MORE_FIELD.test(snake(n)));
    const headers = Object.keys(res.headers || {}).filter(h => !RATE.test(h) && MORE_HEADER.test(h));
    const hint = paging.length ? 'parameter' : PAGE_TEXT.test(opText) ? 'text' : fields.length || headers.length ? 'field' : list.max != null ? 'schema' : byIds ? 'ids' : null;
    const saysAll = FULL_TEXT.test([op.summary, op.description, res.description].filter(Boolean).join(' '));
    lists.push({ path, summary: op.summary || '', operationId: op.operationId || '', field: list.field, paging: paging.map(p => p.name), fields, headers, hint, saysAll, silent: hint === null && !saysAll });
  }
  const general = PAGE_TEXT.test([doc.info?.description, ...(doc.tags || []).map(t => t.description)].filter(Boolean).join(' '));
  return { title: doc.info?.title || '', version: doc.info?.version || '', operations, gets, undescribed, lists, silent: lists.filter(l => l.silent), general };
}

// Tool definitions, as an MCP server or a Claude or OpenAI request lists them.
// Answers are rarely described there, so the name says whether a tool returns a list.
const LIST_NAME = /^(list|search|browse)(_|$)|(_)(list|search)$|(^|_)(list|search|find|browse)_(\w+_)?\w*[^s]s(_(by|for|in|of|from|with)_\w+)?$|^(get|fetch|read|lookup)_(all_|my_|recent_|latest_)?(\w+_)?\w*[^s]s(_(by|for|in|of|from|with)_\w+)?$/i;
const NOT_LIST = /(status|stats|statistics|metrics|analytics|details|settings|options|fees|limits|news|docs|instructions|guidelines|rules|terms|credentials|permissions|capabilities|features|formats|types|categories|languages|countries|regions|currencies|units|models|tools|chapters|topics|hours|series|address|access|progress|process|business|basis|analysis|canvas|status_\w+|usage|counts|totals|tokens|insights|economics|specs|requirements|prices)$/i;
export function checkTools(input) {
  const tools = Array.isArray(input) ? input : input.tools || input.result?.tools || [];
  const lists = [], refused = [], sizes = [];
  for (const t0 of tools) {
    const t = t0.function || t0, root = t?.input_schema || t?.inputSchema || t?.parameters || {};
    if (t?.name) sizes.push({ name: t.name, characters: JSON.stringify({ name: t.name, description: t.description, input_schema: root }).length });
    // What the Claude API does not accept in a tool definition.
    if (t?.name && !/^[a-zA-Z0-9_-]{1,128}$/.test(t.name)) refused.push({ path: t.name, why: 'name' });
    const union = ['anyOf', 'oneOf', 'allOf'].find(k => Array.isArray(root[k]));
    if (t?.name && union) refused.push({ path: t.name, why: union });
    const about = String(t?.description ?? '');
    if (!t?.name || !LIST_NAME.test(snake(t.name)) || NOT_LIST.test(snake(t.name)) || /(^|_)(create|update|delete|add|remove|set|send|post|put)(_|$)/i.test(snake(t.name))) continue;
    const schema = t.input_schema || t.inputSchema || t.parameters || {};
    const paging = Object.entries(schema.properties || {}).map(([name, v]) => ({ name, ...v })).filter(isPaging);
    const output = Object.keys((t.outputSchema || {}).properties || {}).filter(n => MORE_FIELD.test(snake(n)));
    const hint = paging.length ? 'parameter' : PAGE_TEXT.test(about) ? 'text' : output.length ? 'field' : null;
    const saysAll = FULL_TEXT.test(about);
    lists.push({ path: t.name, summary: about.split('\n')[0].slice(0, 160), paging: paging.map(p => p.name), fields: output, hint, saysAll, silent: hint === null && !saysAll });
  }
  return { title: input.serverInfo?.name || '', operations: tools.length, lists, silent: lists.filter(l => l.silent), refused, general: false, tools: true, length: lengthOf(sizes) };
}
// The tool lists of 16 MCP servers had 1.9 to 2.7 characters per token on Claude Haiku 5.5, so this is a rough number.
const PER_TOKEN = 2.35, rough = n => { const step = 10 ** Math.max(0, Math.floor(Math.log10(n || 1)) - 1); return Math.round(n / step) * step; };
function lengthOf(sizes) {
  const characters = sizes.reduce((s, x) => s + x.characters, 0);
  return { characters, tokens: rough(characters / PER_TOKEN), longest: [...sizes].sort((a, b) => b.characters - a.characters).slice(0, 5).map(x => ({ name: x.name, tokens: rough(x.characters / PER_TOKEN) })) };
}

export function check(doc) {
  if (!doc || typeof doc !== 'object') throw new Error('This is not an API document.');
  if (doc.paths) return checkSpec(doc);
  const t = Array.isArray(doc) ? doc : doc.tools || doc.result?.tools;
  if (Array.isArray(t) && t.some(x => (x.function || x)?.name)) return checkTools(doc);
  throw new Error('No API calls or tools found. Paste an OpenAPI or Swagger document, or a list of tool definitions.');
}
