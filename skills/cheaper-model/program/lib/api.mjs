// A working copy of an API, held in memory. Built from an OpenAPI document or from tool definitions,
// the records in the test file, and a few declared rules. Nothing here ever calls the real API.
import { resolve } from './check.js';
import { unpackCall } from './unpack.js';

const clone = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const snake = s => String(s).replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_').toLowerCase();
const plural = w => (/s$/.test(w) ? w : /[^aeiou]y$/.test(w) ? w.slice(0, -1) + 'ies' : /(ch|sh|x|z)$/.test(w) ? w + 'es' : w + 's');
const VERBS = {
  list: ['list', 'search', 'find', 'query', 'browse'], get: ['get', 'fetch', 'read', 'lookup', 'show', 'retrieve'],
  create: ['create', 'add', 'send', 'issue', 'new', 'open', 'book', 'schedule', 'log', 'post', 'submit'],
  update: ['update', 'edit', 'change', 'set', 'modify', 'rename', 'patch'], delete: ['delete', 'remove'],
};
const PAGE = /^(page|page_?number|p)$/, SIZE = /^(limit|per_?page|page_?size|size|count|max_?results|top|take)$/, SKIP = /^(offset|skip|start|start_?index)$/, CURSOR = /^(cursor|after|starting_after|page_?token|next_?token)$/, SEARCH = /^(q|query|search|text|keywords?|term|search_?(term|text|query|string|phrase|words?))$/, PART = /^(.+)_(contains|like|includes)$|^contains_(.+)$/, SORT = /^(sort|sort_?by|sort_?order|order|order_?by|direction|fields|include|expand)$/;

// ---------- schemas ----------

function merged(doc, schema0, depth = 0) {
  const s = resolve(doc, schema0), out = { ...s, properties: { ...s.properties }, required: [...(s.required || [])] };
  const alt = (s.oneOf || s.anyOf || []).map(x => resolve(doc, x)).filter(x => x.type !== 'null');
  if (depth < 6) for (const part of [...(s.allOf || []), ...(!s.properties && !s.items && !s.type && alt.length === 1 ? alt : [])]) {
    const m = merged(doc, part, depth + 1);
    out.type ??= m.type; out.items ??= m.items;
    out.properties = { ...m.properties, ...out.properties }; out.required.push(...m.required);
  }
  return out;
}
const records = (doc, s) => { const i = s.items && merged(doc, s.items); return !!i && (i.type === 'object' || Object.keys(i.properties).length > 0); };

// Where the rows sit in the answer of a list call: [] for a bare list, ['data'] or ['result', 'items'] inside an object, null when the document does not say.
function rowsAt(doc, answer, on, depth = 0) {
  if (!answer) return null;
  const s = merged(doc, answer);
  if (s.items || s.type === 'array') return [];
  const props = Object.entries(s.properties).map(([k, v]) => [k, merged(doc, v)]), lists = props.filter(([, v]) => records(doc, v)), named = lists.filter(([k]) => snake(k) === on || /^(data|items|results|records|rows|list|entries|value)$/.test(snake(k)));
  if (named.length || lists.length === 1) return [(named[0] || lists[0])[0]];
  if (depth < 2) for (const [k, v] of props) if (Object.keys(v.properties).length) { const deep = rowsAt(doc, v, on, depth + 1); if (deep?.length) return [k, ...deep]; }
  return null;
}

// The answer of a list call in its documented shape, with the page fields filled in.
function envelope(doc, schema, path, rows, page, unfilled) {
  const s = merged(doc, schema), out = {};
  for (const [k, v0] of Object.entries(s.properties)) {
    if (k === path[0]) { out[k] = path.length === 1 ? rows : envelope(doc, v0, path.slice(1), rows, page, unfilled); continue; }
    const n = snake(k), v = merged(doc, v0), { total, size, start, more, last, link } = page, no = Number.isFinite(size) ? Math.floor(start / size) + 1 : 1, pages = Number.isFinite(size) ? Math.max(1, Math.ceil(total / size)) : 1, numeric = [].concat(v.type || []).some(t => t === 'integer' || t === 'number');
    if (/^has_?(more|next(_?page)?)$/.test(n)) out[k] = more;
    else if (/^(is_?)?truncated$/.test(n)) out[k] = more;
    else if (/^(total_?pages|last_?page|page_?count|pages|num_?pages)$/.test(n)) out[k] = pages;
    else if (/^(total|total_?(count|items|results|records|elements|size|rows)|num_?(results|found|items))$/.test(n)) out[k] = total;
    else if (/^(page|current_?page|page_?number)$/.test(n) && !Object.keys(v.properties).length) out[k] = no;
    else if (/^(per_?page|page_?size|limit)$/.test(n)) out[k] = Number.isFinite(size) ? size : rows.length;
    else if (/^(count|result_?count|size)$/.test(n)) out[k] = rows.length;
    else if (/^(offset|skip|start|start_?index)$/.test(n)) out[k] = start;
    else if (/^next_?page$/.test(n) && numeric) out[k] = more ? no + 1 : null;
    else if (/^(next|next_?(page|url|link|href|page_?(url|link)|page_?uri)|@odata\.nextlink)$/.test(n)) out[k] = more ? link(no + 1, start + rows.length) : null;
    else if (/^(prev|previous|prev(ious)?_?(page|url|link|page_?(url|link)))$/.test(n)) out[k] = start > 0 ? link(no - 1, Math.max(0, start - size)) : null;
    else if (/^(cursor|next_?(cursor|token|page_?token)|end_?cursor|continuation_?token)$/.test(n)) out[k] = more ? last : null;
    else if (Object.keys(v.properties).length && /^(meta|metadata|pagination|paging|page|page_?info|links?|_links?|summary)$/.test(n)) out[k] = envelope(doc, v0, [], rows, page, unfilled);
    else if (/page|cursor|next|more|total|token/.test(n)) unfilled.push(k);
  }
  return out;
}

// ---------- operations ----------

function fromOpenapi(doc) {
  const ops = [];
  for (const [path, item0] of Object.entries(doc.paths || {})) {
    const item = resolve(doc, item0);
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const o = item[method];
      if (!o) continue;
      const params = [...(item.parameters || []), ...(o.parameters || [])].map(p => resolve(doc, p)).filter(p => p.name && (p.in === 'path' || p.in === 'query'));
      const media = resolve(doc, o.requestBody).content || {};
      const bodyParam = [...(o.parameters || [])].map(p => resolve(doc, p)).find(p => p.in === 'body');
      const body = (media['application/json'] || Object.values(media)[0] || {}).schema || bodyParam?.schema;
      const parts = path.split('/').filter(Boolean), last = parts.at(-1) || '', statics = parts.filter(p => !p.startsWith('{'));
      const isId = last.startsWith('{'), ids = parts.filter(p => p.startsWith('{')).map(p => p.slice(1, -1));
      const listing = method === 'get' && !isId;
      const collection = snake(isId ? statics.at(-1) || '' : last);
      const code = Object.keys(o.responses || {}).find(c => /^2/.test(c));
      const res = code ? resolve(doc, o.responses[code]) : {};
      const answer = res.schema || (res.content?.['application/json'] || {}).schema;
      let kind = listing ? 'list' : { get: 'get', put: 'update', patch: 'update', delete: 'delete' }[method], on = collection;
      if (method === 'post') {
        kind = 'create';
        // POST /orders/{id}/cancel is an action on the order, unless the last word is itself a collection.
        if (!isId && parts.at(-2)?.startsWith('{') && !doc.paths[path]?.get) { kind = 'action'; on = snake(statics.at(-2)); }
        if (isId) kind = 'update';
      }
      ops.push({
        id: `${method.toUpperCase()} ${path}`, method: method.toUpperCase(), path, kind, on, write: method !== 'get',
        key: kind === 'action' ? ids.at(-1) : isId ? ids.at(-1) : undefined, parents: isId || kind === 'action' ? ids.slice(0, -1) : ids,
        params: params.map(p => ({ name: p.name, description: p.description, in: p.in, required: !!p.required || p.in === 'path', schema: resolve(doc, p.schema || p) })),
        body, answer, rows: listing ? rowsAt(doc, answer, collection) : [],
        re: new RegExp('^' + path.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/{[^/]+?}/g, '([^/]+)') + '/?$'), names: ids,
      });
    }
  }
  return ops;
}

// The words of a tool name, verb first: list_orders, shop_list_orders (when every tool starts with "shop") and orders.list all give list, orders.
// {"best": 5}: a search that ranks, as over the articles of a help center. Rare words count more, endings do not, and a record that shares less than a third of what the records know of the question stays out.
const FILLER = new Set('the and for you your our can how what when where why who does did are was were with from that this have has not any there will would could should about into out get'.split(' '));
const stems = x => new Set((String(x).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(w => w.length > 2 && !FILLER.has(w)).map(w => w.slice(0, 5)));
function closest(rows, question, most) {
  const read = rows.map(r => stems(Object.values(r).map(v => (v && typeof v === 'object' ? JSON.stringify(v) : v)).join(' ')));
  // A word that stands in no record says nothing about which one is closest.
  const asked = [...stems(question)].filter(w => read.some(t => t.has(w)));
  const worth = asked.map(w => Math.log(1 + rows.length / (1 + read.filter(t => t.has(w)).length))), all = worth.reduce((a, b) => a + b, 0);
  return rows.map((r, i) => [r, asked.reduce((a, w, n) => a + (read[i].has(w) ? worth[n] : 0), 0)]).filter(([, score]) => score > 0 && score * 3 >= all).sort((a, b) => b[1] - a[1]).slice(0, Number(most) || 5).map(([r]) => r);
}
const LAST = ['list', 'search', 'find', 'get', 'read', 'fetch', 'show', 'create', 'add', 'update', 'edit', 'delete', 'remove'];
function wordsOf(name, prefix) {
  let w = snake(name).split('_').filter(Boolean);
  if (prefix && w.length > 2 && w[0] === prefix) w = w.slice(1);
  const known = x => Object.values(VERBS).some(v => v.includes(x));
  return !known(w[0]) && w.length > 1 && LAST.includes(w.at(-1)) ? [w.at(-1), ...w.slice(0, -1)] : w;
}

// "Continue with next_cursor": the field of the answer that a tool names in its own words, when it has no output schema.
// A field that the model wrote inside the text of another one: https://just-api.ai/claude-parameter-name-in-tool-input
const inside = (op, input) => { const { moved } = unpackCall(input ?? {}, op.body || op.tool?.inputSchema); return moved.length ? { inside: moved.map(({ from, to }) => ({ from, to })) } : null; };
const nextIn = t => (t.outputSchema ? null : JSON.stringify([t.description, t.inputSchema || t.input_schema || t.parameters]).match(/\b(next_?cursor|next_?page_?token|next_?page|next_?offset|has_?more|has_?next(_?page)?)\b/i)?.[1]);

function fromTools(tools) {
  const firsts = tools.map(t => snake((t.function || t).name).split('_')[0]), prefix = tools.length > 2 && new Set(firsts).size === 1 ? firsts[0] : null;
  return tools.map(t0 => {
    const t = t0.function || t0, schema = t.input_schema || t.inputSchema || t.parameters || { type: 'object', properties: {} };
    const words = wordsOf(t.name, prefix), verb = Object.keys(VERBS).find(k => VERBS[k].includes(words[0]));
    const props = Object.keys(schema.properties || {}), noun = words.slice(1).filter(w => !['by', 'for', 'all', 'my', 'recent'].includes(w));
    const key = props.find(p => /^(id|.*_id|.*Id)$/.test(p) && (p === 'id' || snake(p).startsWith((noun[0] || '').replace(/s$/, '')))) || (verb === 'create' ? undefined : props.find(p => /id$/i.test(p)));
    let kind = verb || 'action';
    // get_customer_orders(customer_id) returns a list; get_orders(order_id) returns one record.
    const last = noun.at(-1) || '', own = key && [last.replace(/s$/, '') + '_id', 'id'].includes(snake(key));
    if (kind === 'get' && /[^s]s$/.test(last) && !own) kind = 'list';
    // A preview or a check that the server marks as read-only changes nothing, whatever its name says.
    const reads = t.annotations?.readOnlyHint === true && !['list', 'get'].includes(kind);
    return { id: t.name, tool: { name: t.name, description: t.description || '', inputSchema: schema }, kind, on: plural(noun.join('_') || 'records'), key: kind === 'list' || kind === 'create' ? undefined : key, parents: [], write: !reads && !['list', 'get'].includes(kind), reads, params: [], names: [], body: schema, answer: t.outputSchema, rows: (t.outputSchema && rowsAt(schema, t.outputSchema, plural(noun.join('_') || 'records'))) || [], says: nextIn(t) };
  });
}

export function operations(source, rules = {}) {
  const ops = Array.isArray(source) || source.tools ? fromTools(Array.isArray(source) ? source : source.tools) : fromOpenapi(source);
  for (const [id, r] of Object.entries(rules)) {
    const op = ops.find(o => o.id === id);
    if (!op) throw new Error(`The rule for "${id}" matches no call. Known calls: ${ops.slice(0, 12).map(o => o.id).join(', ')}`);
    if (r.kind && !['list', 'get', 'create', 'update', 'delete', 'action'].includes(r.kind)) throw new Error(`"${r.kind}" is not a kind of call (rule for "${id}").`);
    Object.assign(op, r, r.kind ? { reads: false, write: !['list', 'get'].includes(r.kind) } : {});
  }
  return ops;
}

// ---------- validation ----------

// With `limits` it also refuses too few entries, too long a text and numbers outside the range, as a real API does when it writes. A list call may clamp such a value, so it is let through there.
function invalid(doc, schema0, value, where = '', limits = false) {
  const schema = resolve(doc, schema0);
  if (!schema || !Object.keys(schema).length) return null;
  const m = merged(doc, schema), types = [].concat(m.type || []), described = Object.keys(m.properties).length;
  if (value === null) return types.includes('null') || m.nullable || !types.length ? null : `${where || 'value'} must not be null`;
  const is = { string: typeof value === 'string', integer: Number.isInteger(value), number: typeof value === 'number', boolean: typeof value === 'boolean', array: Array.isArray(value), object: typeof value === 'object' && !Array.isArray(value) };
  if (types.length && !types.some(t => is[t])) return `${where || 'body'} must be of type ${types.join(' or ')}`;
  if (m.enum && !m.enum.includes(value)) return `${where} must be one of ${m.enum.join(', ')}`;
  if (limits) {
    const name = where || 'body', few = (n, min, max, what) => (n < min ? `${name} must have at least ${min} ${what}${min === 1 ? '' : 's'}` : n > max ? `${name} must have at most ${max} ${what}${max === 1 ? '' : 's'}` : null);
    const size = is.array ? few(value.length, m.minItems, m.maxItems, 'item') : is.string ? few([...value].length, m.minLength, m.maxLength, 'character') : null;
    if (size) return size;
    if (is.number) {
      const over = m.exclusiveMinimum === true ? m.minimum : typeof m.exclusiveMinimum === 'number' ? m.exclusiveMinimum : undefined, under = m.exclusiveMaximum === true ? m.maximum : typeof m.exclusiveMaximum === 'number' ? m.exclusiveMaximum : undefined;
      if (value <= over) return `${name} must be more than ${over}`;
      if (value >= under) return `${name} must be less than ${under}`;
      if (value < m.minimum) return `${name} must be at least ${m.minimum}`;
      if (value > m.maximum) return `${name} must be at most ${m.maximum}`;
    }
  }
  if (is.object && (described || m.required.length)) {
    for (const k of m.required) if (value[k] === undefined) return `missing field: ${where ? where + '.' : ''}${k}`;
    for (const [k, v] of Object.entries(value)) {
      const p = m.properties[k];
      if (!p) { if (described && !m.additionalProperties) return `unknown field: ${where ? where + '.' : ''}${k}`; continue; }
      const e = invalid(doc, p, v, (where ? where + '.' : '') + k, limits);
      if (e) return e;
    }
  }
  if (is.array && m.items) for (const [i, v] of value.entries()) { const e = invalid(doc, m.items, v, `${where}[${i}]`, limits); if (e) return e; }
  return null;
}

// The parameter that marks a repeated call as the same one: idempotency_key, or a request id described as such.
const ONCE = /idempoten|^dedup/i;
export const onceKey = op => (op.once !== undefined ? op.once : Object.entries({ ...op.body?.properties }).find(([k, v]) => ONCE.test(snake(k)) || (/^(client_)?(request|operation|transaction)_?(id|key|token)$|^client_?token$/.test(snake(k)) && /idempoten|retr(y|ies)|duplicate|same (key|id|request)/i.test(v?.description || '')))?.[0]);

// ---------- the copy ----------

export function createCopy({ source, data = {}, rules = {}, faults = {} }) {
  const ops = operations(source, rules), db = {}, calls = [], writes = [], notes = new Set(), failed = {}, done = new Map();
  for (const [k, v] of Object.entries(data)) db[snake(k)] = clone(v);
  const table = name => (db[snake(name)] ??= []);
  const idOf = row => row.id ?? row[Object.keys(row).find(k => /_?id$/i.test(k))];
  const newId = c => { const first = idOf(table(c)[0] || {}), like = String(first ?? ''), next = 90000 + table(c).length + 1; if (/^\d+$/.test(like)) return typeof first === 'number' ? next : String(next); const pre = like.match(/^[A-Za-z]+[_-]?/)?.[0] ?? c.slice(0, 3) + '_'; return pre + next; };

  // How many rows one answer holds: what the document says about its size parameter, else the "page" rule.
  function sizes(op) {
    const p = op.tool ? Object.entries(op.body?.properties || {}).map(([name, schema]) => ({ name, schema })) : op.params, found = p.find(x => SIZE.test(snake(x.name))), s = found?.schema || {};
    // Many documents give these numbers only in words: "Max results (default 50, max 100)".
    const text = String(s.description || found?.description || ''), word = re => Number(text.match(re)?.[1]) || undefined;
    const max = Number(s.maximum) || word(/\b(?:max(?:imum)?|up to|at most)(?: of| is|:)? (\d+)/i), first = Number(s.default) || word(/\bdefaults?(?: to| of| is|:)? (\d+)/i);
    const most = Number(op.page && max ? Math.max(op.page, max) : max || op.page) || Infinity;
    return { most, usual: Math.min(most, Number(op.page || first) || Infinity) };
  }

  function fieldFor(row, name) {
    if (name in row) return name;
    const s = snake(name), keys = Object.keys(row);
    return keys.find(k => snake(k) === s) || keys.find(k => snake(k) === s + '_id') || keys.find(k => snake(k) + '_id' === s);
  }

  // from_date, created_after, max_amount: the end of a range, and the field it limits.
  function rangeOf(sample, name) {
    const s = snake(name), low = /(^|_)(from|start|since|after|min|gte?)(_|$)/.test(s), high = /(^|_)(to|end|until|before|max|lte?)(_|$)/.test(s);
    if (low === high) return null;
    const about = s.split('_').filter(w => !/^(from|start|since|after|min|gte?|to|end|until|before|max|lte?|date|time|at|on)$/.test(w)).join('_');
    // Records that last from one moment to another, such as calendar events: a window finds every one that overlaps it.
    const dates = k => /^\d{4}-\d\d-\d\d/.test(instant(sample[k])), first = !about && Object.keys(sample).find(k => /^(start|begin|from)(s|_|$)/.test(snake(k)) && dates(k)), last = first && Object.keys(sample).find(k => /^(end|until|to|finish)(s|_|$)/.test(snake(k)) && dates(k));
    if (last) return { field: low ? last : first, low, overlap: true };
    const keys = Object.keys(sample), dated = keys.filter(k => /^\d{4}-\d\d-\d\d/.test(sample[k])), field = fieldFor(sample, name) || (about ? keys.find(k => snake(k).startsWith(about) && (dated.includes(k) || typeof sample[k] === 'number')) : dated.find(k => /date|created|^on$|time/.test(snake(k))) || dated[0]);
    return field && (dated.includes(field) || typeof sample[field] === 'number') ? { field, low } : null;
  }
  const inWindow = (x, v, low) => { const a = instant(x), b = String(v), zoned = t => /(Z|[+-]\d\d:?\d\d)$/i.test(t); if (!a) return false; if (b.length <= 10 || a.length <= 10) return low ? a.slice(0, 10) >= b.slice(0, 10) : a.slice(0, 10) <= b.slice(0, 10); const [m, n] = zoned(a) && zoned(b) ? [Date.parse(a), Date.parse(b)] : [a.slice(0, 16), b.slice(0, 16).replace(' ', 'T')]; return low ? m > n : m < n; };
  const inRange = (x, v, low) => { if (x === undefined || x === null) return false; const [a, b] = typeof x === 'number' ? [x, Number(v)] : [String(x).slice(0, String(v).length), String(v)]; return low ? a >= b : a <= b; };

  // A cursor that must be a whole number counts rows. Any other cursor is the ID of the last row.
  const whole = (op, name) => { const s = op.tool ? op.body?.properties?.[name] : op.params.find(p => p.name === name)?.schema; return [].concat(s?.type || []).includes('integer'); };

  // {"id": "t_1", "data": {"status": "open"}}: the fields inside belong to the record, unless its records have a field "data" of their own.
  const unwrap = (input, sample) => { const out = {}, plain = x => x && typeof x === 'object' && !Array.isArray(x); for (const [k, v] of Object.entries(input)) if (WRAP.test(snake(k)) && plain(v) && sample && !(k in sample)) Object.assign(out, v); else out[k] = v; return out; };

  function list(op, args) {
    const said = sizes(op);
    let rows = table(op.on), size = said.usual, start = 0;
    const sample = Object.assign({}, ...rows.slice(0, 40).reverse());
    // {"filter": {"number": "318"}}: each entry counts as a parameter of its own.
    const each = o => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) && !op.match?.[k] && !SORT.test(snake(k)) && !fieldFor(sample, k) ? each(v) : [[k, v]]));
    const sizeFirst = each(args).sort(([a], [b]) => SIZE.test(snake(b)) - SIZE.test(snake(a)));
    for (const [name, v] of sizeFirst) {
      if (v === undefined || v === '') continue;
      const s = snake(name), field = op.match?.[name] || fieldFor(sample, name);
      // titleContains, name_like: part of one field, not the whole value.
      const [, before, , behind] = s.match(PART) || [], within = !op.match?.[name] && !field && (before || behind) && fieldFor(sample, before || behind);
      if (within) { const low = String(v).replace(/^%|%$/g, '').toLowerCase(); rows = rows.filter(r => String(r[within] ?? '').toLowerCase().includes(low)); continue; }
      const range = !(PAGE.test(s) || SIZE.test(s) || SKIP.test(s) || CURSOR.test(s)) && !op.match?.[name] && rangeOf(sample, name);
      if (range) rows = rows.filter(r => (range.overlap ? inWindow : inRange)(r[range.field], v, range.low));
      else if (field && !(PAGE.test(s) || SIZE.test(s) || SKIP.test(s))) {
        const low = x => (PHONE.test(snake(field)) ? dial(x) : String(x).toLowerCase()), one = r => { const x = r[field]; return x && typeof x === 'object' && !Array.isArray(x) ? idOf(x) : x; }, known = new Set(table(op.on).map(r => low(one(r)))), means = op.means?.[name]?.[v], want = [].concat(means ?? v).map(low);
        // "all" is a word for no filter, unless a record really has that value.
        if (means === undefined && /^(all|any|\*)$/i.test(v) && !known.has(low(v))) continue;
        if (rows.length && known.size <= 8 && !/id$/i.test(field) && !want.some(w => known.has(w))) notes.add(`${op.id}: no record in "${op.on}" has ${name} "${v}". The values there are ${[...known].filter(x => x !== 'undefined').join(', ')}. If it stands for some of them, add a "means" rule.`);
        rows = rows.filter(r => want.includes(low(one(r))));
      }
      else if (SORT.test(s)) notes.add(`${op.id}: the copy does not apply "${name}". Rows keep the order of the test file.`);
      else if (PAGE.test(s)) start = Math.max(0, (Number(v) || 1) - 1) * (Number.isFinite(size) ? size : 0);
      else if (SIZE.test(s)) { const page = Number(args[Object.keys(args).find(k => PAGE.test(snake(k)))]) || 1; size = Math.min(said.most, Math.max(1, Number(v) || size)); start = (page - 1) * size; }
      else if (SKIP.test(s)) start = Number(v) || 0;
      else if (CURSOR.test(s) && whole(op, name)) start = Number(v) || 0;
      else if (CURSOR.test(s)) { const i = rows.findIndex(r => String(idOf(r)) === String(v)); start = i < 0 ? 0 : i + 1; }
      else if (SEARCH.test(s) && op.best) rows = closest(rows, v, op.best);
      else if (SEARCH.test(s)) { const words = String(v).toLowerCase().split(/\s+/); rows = rows.filter(r => { const t = JSON.stringify(r).toLowerCase(); return words.every(w => t.includes(w)); }); }
      else if (rows.length) notes.add(`${op.id}: the copy ignores "${name}", because no record in "${op.on}" has that field. Add a "match" rule.`);
    }
    // What the tool says when it finds nothing, if a rule gives the text.
    if (!rows.length && op.empty) return { status: 200, body: op.empty, cut: false, asked: start > 0 };
    const out = rows.slice(start, start + size), more = start + out.length < rows.length;
    const cursorName = op.tool ? Object.keys(op.body?.properties || {}).find(k => CURSOR.test(snake(k))) : op.params.find(p => CURSOR.test(snake(p.name)))?.name;
    const following = () => (cursorName && whole(op, cursorName) ? start + out.length : String(idOf(out.at(-1))));
    let body = clone(out);
    if (op.rows?.length) {
      const pageName = op.params.find(p => PAGE.test(snake(p.name)))?.name, skipName = op.params.find(p => SKIP.test(snake(p.name)))?.name, unfilled = [];
      const link = (page, skip) => { if (op.tool) return null; const u = new URLSearchParams(Object.entries(args).filter(([k]) => !op.names.includes(k))); if (skipName && !pageName) u.set(skipName, skip); else u.set(pageName || 'page', page); return op.path.replace(/{([^/]+?)}/g, (_, n) => encodeURIComponent(args[n])) + '?' + u; };
      body = envelope(source, op.answer, op.rows, body, { total: rows.length, size, start, more, last: more ? following() : null, link }, unfilled);
      if (more && unfilled.length) notes.add(`${op.id}: the document promises ${unfilled.join(', ')}, which the copy does not fill in.`);
    } else if (op.more || op.says) {
      const name = op.more || op.says, n = snake(name);
      body = { data: body, [name]: /total/.test(n) ? rows.length : /^has/.test(n) || !/cursor|token|page|offset/.test(n) ? more : !more ? null : /offset/.test(n) ? start + out.length : /cursor|token/.test(n) ? following() : Math.floor(start / size) + 2 };
    }
    else if (more && op.rows === null) notes.add(`${op.id}: the document does not describe the answer, so the copy returns a bare list. If your API adds a total or a next page, set "more" to the name of that field.`);
    return { status: 200, body, cut: more, asked: start > 0 };
  }

  function run(op, args, body) {
    const input = { ...args, ...(body && typeof body === 'object' ? body : {}) };
    const parents = Object.fromEntries((op.parents || []).map(p => [p, args[p]]));
    if (op.kind === 'list') return list(op, { ...args, ...(op.tool ? input : {}) });
    const key = op.key, rows = table(op.on), wanted = key ? input[key] : undefined;
    if (op.kind !== 'get') for (const [k, v] of Object.entries(input)) {
      // A write that names a record the copy should have, but does not, is refused.
      const s = snake(k), at = s.endsWith('_id') && s !== 'id' ? plural(s.slice(0, -3)) : null;
      if (at && k !== key && k !== onceKey(op) && at !== snake(op.on) && (typeof v === 'string' || typeof v === 'number') && db[at]?.length && !db[at].some(r => String(idOf(r)) === String(v))) return { status: 404, body: { error: `not found: ${k} ${v}` } };
    }
    // A trial call, such as confirm: false or dry_run: true, changes nothing.
    const trial = op.reads || Object.entries(input).some(([k, v]) => (/^confirm(ed)?$/.test(snake(k)) && v === false) || (/^(dry_?run|preview|simulate|validate_?only|test_?mode)$/.test(snake(k)) && v === true));
    if (op.kind === 'create' && trial) return { status: 200, trial, body: { preview: true, ...clone(op.tool ? input : body || {}) } };
    if (op.kind === 'create') { const row = { id: newId(op.on), ...parents, ...clone(unwrap(op.tool ? input : body || {}, rows[0])), ...(op.set || {}) }; for (const [name, by] of Object.entries(op.set_by || {})) if (by[input?.[name]]) Object.assign(row, clone(by[input[name]])); rows.push(row); return { status: 201, body: row }; }
    // get_balance and get_account name no record: there is only one.
    const row = wanted === undefined ? (op.kind === 'get' && !key && rows.length === 1 ? rows[0] : undefined) : rows.find(r => Object.entries(r).some(([k, v]) => (k === key || snake(k) === snake(key) || k === 'id' || k === op.match?.[key]) && String(v) === String(wanted)));
    if (!row) {
      if (op.kind === 'action' && !rows.length) { notes.add(`${op.id}: "${op.on}" has no records in the copy, so the call was accepted without checking.`); return { status: 200, body: { ok: true } }; }
      return { status: 404, body: { error: `not found: ${wanted ?? op.on}` } };
    }
    if (op.kind === 'get') return { status: 200, body: clone(row) };
    for (const [field, allowed] of Object.entries(op.only_if || {})) if (![].concat(allowed).includes(row[field])) return { status: 409, body: { error: op.error || `not possible while ${field} is ${row[field]}` } };
    if (trial) return { status: 200, trial, body: { preview: true, ...clone(row) } };
    if (op.kind === 'delete') { rows.splice(rows.indexOf(row), 1); return { status: 200, body: { deleted: true } }; }
    if (op.kind === 'update') Object.assign(row, clone(Object.fromEntries(Object.entries(unwrap(op.tool ? input : body || {}, row)).filter(([k]) => k !== key && k !== onceKey(op)).map(([k, v]) => [op.match?.[k] || (k in row ? k : Object.keys(row).find(f => snake(f) === snake(k)) || k), v]))));
    if (op.set) Object.assign(row, clone(op.set));
    for (const [name, by] of Object.entries(op.set_by || {})) if (by[input[name]]) Object.assign(row, clone(by[input[name]]));
    return { status: 200, body: clone(row) };
  }

  function perform(op, args, body) {
    const doc = Array.isArray(source) ? {} : source, input = op.tool ? args : body;
    let bad = op.body && (op.write || op.tool) ? invalid(doc, op.body, input ?? {}, '', !!op.write) : null;
    if (!op.tool) for (const p of op.params) { if (p.required && (args[p.name] === undefined || args[p.name] === '')) bad ||= `missing parameter: ${p.name}`; if (args[p.name] !== undefined && p.schema?.enum && !p.schema.enum.map(String).includes(String(args[p.name]))) bad ||= `${p.name} must be one of ${p.schema.enum.join(', ')}`; }
    // A call repeated with the same idempotency key gets the first answer again and changes nothing. The same update sent twice counts once too.
    const k = onceKey(op), keyed = !!(k && input?.[k]), sent = !bad && op.write && (keyed ? op.id + ' ' + input[k] : op.kind === 'update' && !op.set ? op.id + ' ' + JSON.stringify([args, body]) : null), before = sent && done.get(sent);
    const old = !bad && op.write && op.kind === 'update' ? run({ ...op, kind: 'get', only_if: undefined }, args, body) : null;
    let res = bad ? { status: 400, body: { error: bad } } : before && (keyed || JSON.stringify(before.row) === JSON.stringify(run({ ...op, kind: 'get', only_if: undefined }, args, body).body)) ? { ...before.res, again: true } : run(op, args, body);
    if (sent && res.status < 300 && !res.trial && !res.again) done.set(sent, { res: clone(res), row: clone(res.body) });
    if (op.write && res.status < 300 && !res.trial && !res.again) {
      const same = old?.status === 200 ? unchanged(op, (op.tool ? args : body) || {}, old.body) : [];
      writes.push({ call: op.id, with: clone(op.tool ? args : { ...Object.fromEntries((op.names || []).map(n => [n, args[n]])), ...(body || {}) }), ...(same.length && { same }) });
      if (faults[op.id] === 'timeout_once' && !failed[op.id]) { failed[op.id] = true; res = { status: 504, body: { error: 'gateway timeout' } }; }
    }
    calls.push({ call: op.id, input: clone(op.tool ? args : { ...args, ...(body ? { body } : {}) }), status: res.status, out: JSON.stringify(res.body ?? null).slice(0, 500), ...(res.cut && { cut: true }), ...(res.asked && { next_page: true }), ...inside(op, input) });
    return { status: res.status, body: res.body };
  }

  function http({ method = 'GET', path = '/', body }) {
    const u = new URL(path, 'http://copy.local'), m = method.toUpperCase();
    // A fixed path such as /orders/search wins over /orders/{id}.
    const same = ops.filter(o => o.re?.test(u.pathname)).sort((a, b) => a.names.length - b.names.length), op = same.find(o => o.method === m);
    if (!op) { const status = same.length ? 405 : 404; calls.push({ call: `${m} ${u.pathname}`, input: {}, status }); return { status, body: { error: same.length ? 'method not allowed' : 'no such path' } }; }
    const args = Object.fromEntries(u.searchParams), hit = u.pathname.match(op.re);
    op.names.forEach((n, i) => { args[n] = decodeURIComponent(hit[i + 1]); });
    const known = new Set([...op.params.map(p => p.name), ...op.names]);
    // An undocumented page parameter still works, as it does on many real APIs.
    for (const k of Object.keys(args)) if (!known.has(k) && !(PAGE.test(snake(k)) || SKIP.test(snake(k)) || SIZE.test(snake(k)))) delete args[k];
    return perform(op, args, body);
  }

  function tool(name, args = {}) {
    const op = ops.find(o => o.tool?.name === name);
    return op ? perform(op, args) : { status: 404, body: { error: 'no such tool' } };
  }
  return { ops, db, calls, writes, notes, http, tool, sizes };
}

// Can a caller ask this list for more rows? Undocumented page parameters work over HTTP, not on tools.
// "07700 900123" and "07700900123" are the same number.
const PHONE = /(^|_)(phone|telephone|mobile|whatsapp|cell|tel|fax)(_|$)/, dial = x => String(x).replace(/[\s().-]/g, '');
export const pageable = op => !op.tool || Object.keys(op.body?.properties || {}).some(p => PAGE.test(snake(p)) || SKIP.test(snake(p)) || CURSOR.test(snake(p)));

// ---------- outcomes ----------

const TEXT = /(^|_)(text|message|reason|note|notes|comment|comments|description|body|subject|title|summary|content|explanation|details|memo|question)$/;
// "14:00Z", "14:00:00.000Z" and "15:00+01:00" are the same moment. A time without a zone stays without one.
// {"dateTime": "2027-01-07T10:00:00Z"} or {"date": "2027-01-07"}, as calendars write it, or the plain text.
const instant = x => String((x && typeof x === 'object' ? x.dateTime ?? x.date : x) ?? '');
const WHEN = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/i;
const moment = v => { const zone = /(Z|[+-]\d\d:\d\d)$/i.test(v), d = new Date(v.replace(' ', 'T') + (zone ? '' : 'Z')); return isNaN(d) ? v : d.toISOString().replace(/\.000Z$/, 'Z').replace(/Z$/, zone ? 'Z' : ''); };
// Numbers and numeric strings compare equal, because an id in a path is always text. A wrong type in a body was refused earlier.
function tidy(v, k = '', free) {
  if (Array.isArray(v)) return v.map(x => tidy(x, k, free)).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([n, x]) => x !== undefined && x !== null && x !== '' && !ONCE.test(snake(n))).sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, x]) => [n, tidy(x, n, free)]));
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string' && !free.has(k) && PHONE.test(snake(k))) return dial(v);
  if (typeof v === 'string' && !free.has(k) && WHEN.test(v.trim())) return moment(v.trim());
  if (typeof v === 'string') return free.has(k) || (TEXT.test(snake(k)) && !free.fixed?.has(k)) || (v.length > 60 && /\s/.test(v)) ? '(text)' : v.trim().replace(/\s+/g, ' ').replace(/[.,;]+$/, '');
  return v;
}
// Many update calls take the whole record. A value the record has already changes nothing: the paths of such fields, without the ID.
const WRAP = /^(data|fields?|values?|properties|attributes|patch|changes|updates?|row|record)$/;
function unchanged(op, input, row) {
  const has = (k, v) => { const f = op.match?.[k] || (k in row ? k : Object.keys(row).find(x => snake(x) === snake(k))); return f !== undefined && JSON.stringify(row[f]) === JSON.stringify(v); }, out = [];
  for (const [k, v] of Object.entries(input)) {
    if (k === op.key || k === onceKey(op) || op.names?.includes(k)) continue;
    if (WRAP.test(snake(k)) && v && typeof v === 'object' && !Array.isArray(v) && !(k in row)) out.push(...Object.keys(v).filter(n => has(n, v[n])).map(n => k + '.' + n)); else if (has(k, v)) out.push(k);
  }
  return out;
}
// A write without the fields that stayed the same, except those that an expected write names.
export function bare(w, expected = []) {
  if (!w.same?.length) return w;
  const at = (o, path) => path.split('.').reduce((x, k) => (x && typeof x === 'object' ? x[k] : undefined), o), out = clone(w.with), whole = f => f in w.with;
  for (const f of w.same) if (!expected.some(e => e.call === w.call && (whole(f) ? e.with?.[f] : at(e.with, f)) !== undefined)) { if (whole(f)) delete out[f]; else { const i = f.indexOf('.'); delete out[f.slice(0, i)][f.slice(i + 1)]; } }
  return { call: w.call, with: out };
}
// Fields with a list of allowed values are never free text, also when they are called "reason".
const fixedOf = new WeakMap();
const fixed = op => { if (!fixedOf.has(op)) { const set = new Set(), walk = (x, k, d) => { if (!x || typeof x !== 'object' || d > 8) return; if (Array.isArray(x.enum) && k) set.add(k); for (const [n, p] of Object.entries(x.properties || {})) walk(p, n, d + 1); walk(x.items, k, d + 1); for (const y of [x.anyOf, x.oneOf, x.allOf].flat()) walk(y, k, d + 1); }; walk(op.body, '', 0); fixedOf.set(op, set); } return fixedOf.get(op); };
// Fields whose expected value is "(text)" are free text, whatever their name.
export function freeFields(writes = [], out = {}, ops = []) {
  for (const op of ops) if (op.write !== false && fixed(op).size) (out[op.id] ??= new Set()).fixed = fixed(op);
  const walk = (v, k, set) => { if (v === '(text)') set.add(k); else if (v && typeof v === 'object') for (const [n, x] of Object.entries(v)) walk(x, Array.isArray(v) ? k : n, set); };
  for (const w of writes) walk(w.with, '', (out[w.call] ??= new Set()));
  return out;
}
// Compares one accepted write with an expected one. Returns the fields it filled in beyond the expected ones, or null when they differ.
// A field that only repeats the default of the document changes nothing, so it does not count.
const usual = s => { const w = s?.default ?? String(s?.description || '').match(/\bdefaults?(?: to| of| is|:)? ["'`]?([\w.-]*\w)/i)?.[1]; return w === undefined ? undefined : String(w); };
const choice = e => (e && typeof e === 'object' && !Array.isArray(e) && Object.keys(e).length === 1 && Array.isArray(e.one_of) && e.one_of.length ? e.one_of : null);
function covers(e, g, schema, at = '') {
  if (choice(e)) { for (const x of e.one_of) { const r = covers(x, g, schema, at); if (r) return r; } return null; }
  if (Array.isArray(e) || Array.isArray(g)) {
    if (!Array.isArray(e) || !Array.isArray(g) || e.length !== g.length) return null;
    const left = [...g], out = [];
    for (const x of e) { const i = left.findIndex(y => covers(x, y, schema?.items, at)); if (i < 0) return null; out.push(...covers(x, left.splice(i, 1)[0], schema?.items, at)); }
    return out;
  }
  if (!e || !g || typeof e !== 'object' || typeof g !== 'object') return e === g ? [] : null;
  const out = [];
  for (const k of new Set([...Object.keys(e), ...Object.keys(g)])) {
    const s = schema?.properties?.[k], name = at + k, plain = x => typeof x !== 'object' && String(x) === usual(s);
    if (!(k in g)) { if (!plain(e[k])) return null; } else if (!(k in e)) { if (!plain(g[k])) out.push({ field: name, value: g[k] }); } else { const r = covers(e[k], g[k], s, name + '.'); if (!r) return null; out.push(...r); }
  }
  return out;
}
export function compare(expected, writes, ops) {
  const free = freeFields(expected, {}, ops), t = w => { const k = onceKey(ops.find(o => o.id === w.call) || {}), { [k]: _, ...rest } = w.with; return tidy(rest, '', free[w.call] || new Set()); }, left = [...writes], extra = [];
  if (left.length !== expected.length) return null;
  // Exact matches go first, so that a write with extra fields never takes the place of an exact one.
  const todo = [];
  const take = (w, only) => { const schema = ops.find(o => o.id === w.call)?.body; for (const [i, g] of left.entries()) { const c = g.call === w.call && covers(t(w), t(g), schema)?.filter(x => !g.same?.includes(x.field)); if (c && (!only || !c.length)) { left.splice(i, 1); return c; } } return null; };
  for (const w of expected) if (!take(w, true)) todo.push(w);
  for (const w of todo) { const c = take(w, false); if (!c) return null; extra.push(...c.filter(x => !(w.may || []).includes(x.field))); }
  return extra;
}
// The expected writes with one value in the place of each "one_of": the value the agent used, or else the first.
export const settle = (expected, writes = []) => {
  const none = new Set(), pick = (e, k, got) => { const c = choice(e); if (c) return c.find(x => got.some(g => g && k in g && JSON.stringify(x) === JSON.stringify(g[k]))) ?? c.find(x => got.some(g => g && k in g && JSON.stringify(tidy(x, k, none)) === JSON.stringify(tidy(g[k], k, none)))) ?? c[0]; if (Array.isArray(e)) return e.map(x => pick(x, k, got)); return e && typeof e === 'object' ? Object.fromEntries(Object.entries(e).map(([n, x]) => [n, pick(x, n, k ? got.map(g => g?.[k]) : got)])) : e; };
  return expected.map(w => ({ ...w, with: pick(w.with, '', writes.filter(g => g.call === w.call).map(g => g.with)) }));
};
// What an agent did, without the wording: the accepted writes, in any order.
export const outcome = (writes, free = {}) => writes.map(w => JSON.stringify({ call: w.call, with: tidy(w.with, '', free[w.call] || new Set()) })).sort();
export const answerKey = a => (a == null ? '' : String(a).toLowerCase().replace(/(\d),(?=\d{3})/g, '$1').replace(/[*_`"“”.]+$/g, '').replace(/^[*_`"“”$€£]+/g, '').trim().replace(/^(-?\d+)(?:\.0+|(\.\d*?[1-9])0+)$/, '$1$2'));
