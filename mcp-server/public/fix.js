// Finds what the Claude API refuses in a tool list and writes a corrected list.
// The same file runs in the browser and in the MCP server. Rules: https://just-api.ai/claude-tool-schema-errors
const NAME = /^[a-zA-Z0-9_-]{1,128}$/, KEY = /^[a-zA-Z0-9_.-]{1,64}$/, UNIONS = ['allOf', 'anyOf', 'oneOf'];
const TYPES = ['array', 'boolean', 'integer', 'null', 'number', 'object', 'string'];
const ALIAS = { int: 'integer', long: 'integer', float: 'number', double: 'number', decimal: 'number', bool: 'boolean', str: 'string', text: 'string', date: 'string', datetime: 'string', uuid: 'string', dict: 'object', map: 'object', list: 'array', none: 'null' };
const KIND = {};
const kinds = (k, words) => words.split(' ').forEach(w => { KIND[w] = k; });
kinds('string', '$schema $id $ref $anchor $dynamicRef $dynamicAnchor $comment title description pattern format contentEncoding contentMediaType');
kinds('number', 'multipleOf maximum exclusiveMaximum minimum exclusiveMinimum');
kinds('count', 'maxLength minLength maxItems minItems maxContains minContains maxProperties minProperties');
kinds('boolean', 'uniqueItems deprecated readOnly writeOnly');
kinds('schema', 'additionalProperties propertyNames items contains not if then else unevaluatedItems unevaluatedProperties contentSchema');
kinds('map', 'properties patternProperties $defs definitions dependentSchemas');
kinds('schemas', 'allOf anyOf oneOf prefixItems');
kinds('list', 'enum examples');
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const code = s => '`' + s + '`';
const words = (a, last) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ` ${last} ` + a.at(-1);
const strings = v => Array.isArray(v) && v.every(x => typeof x === 'string') && new Set(v).size === v.length;

// Every place where a schema breaks JSON Schema draft 2020-12.
export function faults(s, at = '', found = []) {
  const bad = why => found.push({ at: at || 'the schema', why });
  if (typeof s === 'boolean') return found;
  if (!isObj(s)) { bad('is not a schema'); return found; }
  for (const k of Object.keys(s)) {
    const v = s[k], kind = KIND[k], no = why => found.push({ at: at ? `${at}.${k}` : k, why });
    if (kind === 'string' && typeof v !== 'string') no('must be text');
    else if (kind === 'number' && (typeof v !== 'number' || (k === 'multipleOf' && v <= 0))) no('must be a number');
    else if (kind === 'count' && !(Number.isInteger(v) && v >= 0)) no('must be a whole number');
    else if (kind === 'boolean' && typeof v !== 'boolean') no('must be true or false');
    else if (kind === 'list' && !Array.isArray(v)) no('must be a list');
    else if (kind === 'schema') faults(v, at ? `${at}.${k}` : k, found);
    else if (kind === 'map') { if (!isObj(v)) no('must be an object'); else for (const p of Object.keys(v)) faults(v[p], at ? `${at}.${k}.${p}` : `${k}.${p}`, found); }
    else if (kind === 'schemas') { if (!Array.isArray(v) || !v.length) no('must be a list with at least one schema'); else v.forEach((x, i) => faults(x, `${at ? at + '.' : ''}${k}[${i}]`, found)); }
    else if (k === 'required' && !strings(v)) no('must be a list of names, each once');
    else if (k === 'type' && !(TYPES.includes(v) || (strings(v) && v.length && v.every(t => TYPES.includes(t))))) no('is not one of the seven JSON types');
    else if (k === 'dependentRequired' && !(isObj(v) && Object.values(v).every(strings))) no('must map names to lists of names');
    else if (k === 'dependencies') { if (!isObj(v)) no('must be an object'); else for (const p of Object.keys(v)) if (!strings(v[p])) faults(v[p], `${at ? at + '.' : ''}${k}.${p}`, found); }
  }
  return found;
}

// Puts right the faults above where the meaning is clear. say(text) records each change.
function repair(s, at, say) {
  const where = at || 'the schema';
  if (typeof s === 'boolean') return s;
  if (typeof s === 'string' && (TYPES.includes(s) || ALIAS[s])) { say(`${where}: "${s}" is now a schema of that type`); return { type: ALIAS[s] || s }; }
  if (!isObj(s)) { say(`${where}: was ${JSON.stringify(s)?.slice(0, 40)}, now an empty schema`); return {}; }
  const o = { ...s }, p = k => at ? `${at}.${k}` : k;
  const drop = (k, why) => { delete o[k]; say(`${p(k)}: removed, ${why}`); };
  const fixType = t => { const l = String(t).toLowerCase(); return TYPES.includes(l) ? l : ALIAS[l]; };
  if (own(o, 'type') && !(TYPES.includes(o.type) || (strings(o.type) && o.type.length && o.type.every(t => TYPES.includes(t))))) {
    const list = [].concat(o.type), t = [...new Set(list.map(fixType))];
    if (!t.length || t.includes(undefined)) drop('type', `${JSON.stringify(s.type)} is not a JSON type`);
    else { o.type = t.length > 1 ? t : t[0]; say(`${p('type')}: ${JSON.stringify(s.type)} is now ${JSON.stringify(o.type)}`); }
  }
  for (const [ex, lim] of [['exclusiveMinimum', 'minimum'], ['exclusiveMaximum', 'maximum']]) if (typeof o[ex] === 'boolean') {
    if (o[ex] && typeof o[lim] === 'number') { o[ex] = o[lim]; delete o[lim]; say(`${p(ex)}: now holds the limit itself`); } else drop(ex, 'it must be a number');
  }
  if (Array.isArray(o.items)) {
    if (o.items.length) { o.prefixItems = o.items; delete o.items; say(`${p('items')}: a list of schemas is now called prefixItems`); if (own(o, 'additionalItems')) { o.items = o.additionalItems; delete o.additionalItems; } }
    else drop('items', 'it was an empty list');
  }
  if (own(o, 'required') && !strings(o.required)) {
    const list = Array.isArray(o.required) ? [...new Set(o.required.filter(x => typeof x === 'string'))] : [];
    if (list.length) { o.required = list; say(`${p('required')}: now lists each name once`); } else { delete o.required; if (typeof s.required !== 'boolean') say(`${p('required')}: removed, it was not a list of names`); }
  }
  for (const k of Object.keys(o)) {
    const v = o[k], kind = KIND[k];
    if (kind === 'string' && typeof v !== 'string') { if (typeof v === 'number' || (strings(v) && v.length)) { o[k] = [].concat(v).join(' '); say(`${p(k)}: now text`); } else drop(k, 'it was not text'); }
    else if (kind === 'number' && (typeof v !== 'number' || (k === 'multipleOf' && v <= 0))) { if (typeof v === 'string' && v.trim() && isFinite(v) && !(k === 'multipleOf' && +v <= 0)) { o[k] = +v; say(`${p(k)}: now a number`); } else drop(k, 'it was not a usable number'); }
    else if (kind === 'count' && !(Number.isInteger(v) && v >= 0)) { if (typeof v === 'string' && /^\d+$/.test(v)) { o[k] = +v; say(`${p(k)}: now a number`); } else drop(k, 'it was not a whole number'); }
    else if (kind === 'boolean' && typeof v !== 'boolean') { if (v === 'true' || v === 'false') { o[k] = v === 'true'; say(`${p(k)}: now true or false`); } else drop(k, 'it was not true or false'); }
    else if (kind === 'list' && !Array.isArray(v)) { if (k === 'examples' && v != null) { o[k] = [v]; say(`${p(k)}: now a list`); } else drop(k, 'it was not a list'); }
    else if (kind === 'schema') o[k] = repair(v, p(k), say);
    else if (kind === 'map') {
      if (!isObj(v)) { if (Array.isArray(v) && !v.length) { o[k] = {}; say(`${p(k)}: an empty list is now an empty object`); } else drop(k, 'it was not an object'); continue; }
      const m = o[k] = {}, needed = [];
      for (const q of Object.keys(v)) { if (isObj(v[q]) && v[q].required === true) needed.push(q); m[q] = repair(v[q], `${p(k)}.${q}`, say); }
      if (k === 'properties' && needed.length) { o.required = [...new Set([...(o.required || []), ...needed])]; say(`${p('required')}: now lists ${words(needed.map(code), 'and')}, which had "required": true of ${needed.length > 1 ? 'their' : 'its'} own`); }
    } else if (kind === 'schemas') { if (!Array.isArray(v) || !v.length) drop(k, 'it was not a list of schemas'); else o[k] = v.map((x, i) => repair(x, `${p(k)}[${i}]`, say)); }
    else if (k === 'dependentRequired' && !(isObj(v) && Object.values(v).every(strings))) drop(k, 'it did not map names to lists of names');
    else if (k === 'dependencies' && !isObj(v)) drop(k, 'it was not an object');
    else if (k === 'dependencies') o[k] = Object.fromEntries(Object.entries(v).map(([q, x]) => [q, strings(x) ? x : repair(x, `${p(k)}.${q}`, say)]));
  }
  return o;
}

const clean = (s, max) => s.replace(max === 64 ? /[^a-zA-Z0-9_.-]+/g : /[^a-zA-Z0-9_-]+/g, '_').replace(/^_+(?=.)|_+$/g, '').slice(0, max);
const unique = (s, taken, max) => { let n = s, i = 2; while (taken.has(n)) n = s.slice(0, max - 1 - String(i).length) + '_' + i++; taken.add(n); return n; };

// Parameter names at the top level, also inside the variants.
const parts = s => isObj(s) ? [s, ...UNIONS.flatMap(u => Array.isArray(s[u]) ? s[u].flatMap(parts) : []), ...['if', 'then', 'else', 'not'].flatMap(k => parts(s[k]))] : [];
function renameKeys(s, say) {
  const all = parts(s), keys = new Set(all.flatMap(x => isObj(x.properties) ? Object.keys(x.properties) : [])), map = {};
  const taken = new Set([...keys].filter(k => KEY.test(k)));
  for (const k of keys) if (!KEY.test(k)) { map[k] = unique(clean(k, 64) || 'field', taken, 64); say(`parameter "${k}" is now ${code(map[k])}`); }
  if (!Object.keys(map).length) return s;
  const to = k => own(map, k) ? map[k] : k;
  const go = x => {
    if (!isObj(x)) return x;
    const o = { ...x };
    if (isObj(x.properties)) o.properties = Object.fromEntries(Object.entries(x.properties).map(([k, v]) => [to(k), v]));
    if (Array.isArray(x.required)) o.required = x.required.map(to);
    for (const d of ['dependentRequired', 'dependentSchemas']) if (isObj(x[d])) o[d] = Object.fromEntries(Object.entries(x[d]).map(([k, v]) => [to(k), Array.isArray(v) ? v.map(to) : go(v)]));
    for (const u of UNIONS) if (Array.isArray(x[u])) o[u] = x[u].map(go);
    for (const k of ['if', 'then', 'else', 'not']) if (own(x, k)) o[k] = go(x[k]);
    return o;
  };
  return go(s);
}

const free = v => v === true || (isObj(v) && !Object.keys(v).length);
const only = v => isObj(v) ? (own(v, 'const') ? [v.const] : Array.isArray(v.enum) ? v.enum : null) : null;
const both = (a, b) => free(a) ? b : free(b) || !isObj(a) || !isObj(b) ? a : ['properties', 'items', 'anyOf', 'oneOf', 'allOf', '$ref'].some(k => own(a, k) || own(b, k)) ? a : { ...a, ...b };

// One flat object in place of anyOf, oneOf or allOf at the top level. The rule moves into the description.
function flatten(root, say, warn) {
  const deref = b => {
    for (let i = 0; i < 8 && isObj(b) && typeof b.$ref === 'string' && b.$ref.startsWith('#/'); i++) {
      const t = b.$ref.slice(2).split('/').reduce((o, k) => o?.[decodeURIComponent(k).replace(/~1/g, '/').replace(/~0/g, '~')], root);
      if (!isObj(t)) break;
      const { $ref, ...rest } = b; b = { ...t, ...rest };
    }
    return b;
  };
  const rules = [], lost = [], seen = []; let exact = false, many = false, left = 3000;
  // The names that "not" forbids, when that is all it says.
  const absent = n => {
    if (!isObj(n)) return null;
    if (strings(n.required) && n.required.length === 1 && Object.keys(n).every(k => k === 'required' || k === 'type' || (k === 'properties' && Object.values(n[k]).every(free)))) return n.required;
    if (Array.isArray(n.anyOf) && Object.keys(n).length === 1) { const l = n.anyOf.map(absent); return l.every(Boolean) ? l.flat() : null; }
    return null;
  };
  const condition = b => {
    const need = x => {
      const y = deref(x); if (!isObj(y)) return null;
      const c = Object.entries(y.properties || {}).filter(([, v]) => !free(v)), gone = own(y, 'not') ? absent(y.not) : [];
      if (!gone || c.some(([, v]) => !only(v)) || Object.keys(y).some(k => !['properties', 'required', 'type', 'not'].includes(k))) return null;
      const l = { is: c.map(([k, v]) => [code(k), words(only(v).map(x => JSON.stringify(x)), 'or')]), given: (y.required || []).filter(k => !c.some(([n]) => n === k)).map(code), gone: gone.map(code) };
      return l.is.length + l.given.length + l.gone.length ? l : null;
    };
    const none = { is: [], given: [], gone: [] }, some = l => l.is.length + l.given.length + l.gone.length, be = l => l.length > 1 ? 'are' : 'is';
    const i = need(b.if), t = b.then === undefined ? none : need(b.then), e = b.else === undefined ? none : need(b.else);
    if (!i || !t || !e || !(some(t) || some(e))) { lost.push({ if: b.if, ...(own(b, 'then') && { then: b.then }), ...(own(b, 'else') && { else: b.else }) }); return; }
    const when = words([...i.is.map(([k, v]) => `${k} is ${v}`), i.given.length && `${words(i.given, 'and')} ${be(i.given)} given`, i.gone.length && `${words(i.gone, 'and')} ${be(i.gone)} not given`].filter(Boolean), 'and');
    const must = l => words([...l.is.map(([k, v]) => `${k} must be ${v}`), l.given.length && `${words(l.given, 'and')} ${be(l.given)} required`, l.gone.length && `${words(l.gone, 'and')} must be left out`].filter(Boolean), 'and');
    if (some(t)) rules.push(`If ${when}, ${must(t)}.`);
    if (some(e)) rules.push(`${some(t) ? 'Otherwise' : `Unless ${when}`}, ${must(e)}.`);
  };
  const variants = (b, top, depth = 0) => {
    b = deref(b);
    if (left-- < 0) many = true;
    if (!isObj(b) || depth > 6 || many) return [{ props: {}, req: [], not: [], open: true }];
    const base = { props: isObj(b.properties) ? b.properties : {}, req: b.required || [], not: [], open: b.additionalProperties !== false };
    seen.push(base);
    if (!top) {
      if (own(b, 'if')) condition(b);
      const rest = {};
      for (const k of ['dependentRequired', 'dependentSchemas', 'minProperties', 'maxProperties', 'patternProperties', 'propertyNames']) if (own(b, k)) rest[k] = b[k];
      if (Object.keys(rest).length) lost.push(rest);
    }
    if (own(b, 'not') && !top) { const n = b.not, a = absent(n); if (a) base.not = a; else if (isObj(n) && strings(n.required) && Object.keys(n).length === 1) rules.push(`Do not pass ${words(n.required.map(code), 'and')} together.`); else lost.push({ not: n }); }
    let out = [base];
    const times = l => { if (out.length * l.length > 64) many = true; out = out.flatMap(x => l.slice(0, 65).map(y => ({ props: { ...x.props, ...Object.fromEntries(Object.entries(y.props).map(([k, v]) => [k, own(x.props, k) ? both(x.props[k], v) : v])) }, req: [...new Set([...x.req, ...y.req])], not: [...x.not, ...y.not], open: x.open && y.open }))).slice(0, 65); };
    for (const x of Array.isArray(b.allOf) ? b.allOf : []) times(variants(x, false, depth + 1));
    for (const u of ['anyOf', 'oneOf']) if (Array.isArray(b[u])) { if (u === 'oneOf') exact = true; times(b[u].flatMap(x => variants(x, false, depth + 1))); }
    return out;
  };
  const all = variants(root, true), used = UNIONS.filter(u => Array.isArray(root[u]));
  const { allOf, anyOf, oneOf, properties, required, ...rest } = root;
  const from = many ? seen : all, props = {}, keys = [...new Set(from.flatMap(v => Object.keys(v.props)))];
  for (const k of keys) {
    let l = []; for (const v of from) if (own(v.props, k) && !l.some(x => same(x, v.props[k]))) l.push(v.props[k]);
    if (l.length > 1) l = l.filter(x => !free(x));
    if (l.length < 2) props[k] = l[0] ?? {};
    else if (l.every(x => only(x) && Object.keys(x).every(q => ['const', 'enum', 'type'].includes(q)))) props[k] = { ...(l.every(x => x.type && x.type === l[0].type) && { type: l[0].type }), enum: [...new Set(l.flatMap(only))] };
    else props[k] = { anyOf: l };
  }
  const common = many ? root.required || [] : all[0].req.filter(k => all.every(v => v.req.includes(k)));
  const out = { ...rest, type: 'object', properties: props, ...(common.length && { required: common }) };
  if (!own(rest, 'additionalProperties') && !many && all.every(v => !v.open)) out.additionalProperties = false;
  let sets = [];
  if (many) warn('It has more than 64 combinations, so describe by hand which parameters belong together.');
  else if (all.length > 1) {
    sets = all.map(v => {
      const fixed = Object.entries(v.props).filter(([k, x]) => only(x)?.length === 1 && all.some(w => !same(w.props[k], x)));
      return { names: v.req.filter(k => !common.includes(k) && !fixed.some(([f]) => f === k)).map(code), fixed: fixed.map(([k, x]) => `${code(k)} set to ${JSON.stringify(only(x)[0])}`), not: v.not.map(code) };
    }).filter((x, i, a) => a.findIndex(y => same(x, y)) === i);
    const plain = sets.every(x => x.names.length === 1 && !x.fixed.length && (!x.not.length || exact));
    const text = x => [words([...x.fixed, ...x.names], 'and') || 'no other required parameter', x.not.length && !plain ? `without ${words(x.not, 'or')}` : ''].filter(Boolean).join(' ');
    if (sets.length > 1) rules.unshift(plain ? `Pass ${exact ? 'exactly' : 'at least'} one of ${words(sets.map(x => x.names[0]), 'or')}.` : `Pass ${exact ? 'exactly' : 'at least'} one of these combinations: ${sets.map((x, i) => `(${i + 1}) ${text(x)}`).join('; ')}.`);
  }
  say(`${words(used.map(code), 'and')} at the top level: now one object${rules.length ? ', with the rule in the description' : ''}`);
  for (const l of lost) warn(`This rule is no longer in the schema, so say it in the description: ${JSON.stringify(l).slice(0, 300)}`);
  if (JSON.stringify(out).match(/"\$ref":"#\/(allOf|anyOf|oneOf)\//)) warn('A $ref points into a variant that is gone. Move its target to $defs.');
  return { schema: out, rule: [...new Set(rules)].join(' ') };
}

// Takes an MCP tools/list result, a "tools" array for the Claude API, or one tool. Returns the same shape, corrected.
export function fixTools(input) {
  const box = isObj(input?.result) && Array.isArray(input.result.tools) ? input.result : isObj(input) && Array.isArray(input.tools) ? input : null;
  const list = Array.isArray(input) ? input : box ? box.tools : isObj(input) && typeof input.name === 'string' ? [input] : null;
  if (!list?.length || !list.every(isObj)) throw new Error('No tool list was found. Paste the answer of tools/list, or the tools array you send to the Claude API.');
  let size = 0; const count = v => { if (++size > 3e6) throw new Error('This list is too large to read.'); if (v && typeof v === 'object') for (const k in v) count(v[k]); };
  count(list);
  const changes = [], names = {}, taken = new Set(list.map(t => t.name).filter(n => NAME.test(n || '')));
  const mcp = isObj(input?.result) || list.some(t => own(t, 'inputSchema') || own(t, 'annotations') || own(t, 'outputSchema')), KEYNAME = mcp ? 'inputSchema' : 'input_schema';
  const tools = list.map((t, i) => {
    let wrapped = false;
    if (t.type === 'function' && isObj(t.function)) { t = t.function; wrapped = true; }
    if (typeof t.type === 'string' && t.type !== 'custom' && t.type !== 'function') return t;
    const did = [], todo = [], say = x => did.push(x), warn = x => todo.push(x), why = new Set(), out = { ...t };
    if (wrapped) { why.add('format'); say('the "function" wrapper is gone, Claude takes the tool itself'); }
    if (!NAME.test(t.name || '')) { out.name = unique(clean(String(t.name ?? ''), 128) || `tool_${i + 1}`, taken, 128); if (t.name) names[t.name] = out.name; why.add('name'); say(`name: now ${code(out.name)}`); }
    let K = ['inputSchema', 'input_schema', 'parameters'].find(k => own(t, k));
    if (K === 'parameters' || (K === 'input_schema' && mcp)) {
      let s = t[K];
      if (isObj(s) && !own(s, 'type') && !own(s, 'properties') && !own(s, '$ref') && !UNIONS.some(u => own(s, u)) && Object.values(s).every(isObj)) s = { type: 'object', properties: s };
      delete out[K]; out[KEYNAME] = s; why.add('format'); say(`${K}: now called ${KEYNAME}`); t = { ...t, [KEYNAME]: s }; K = KEYNAME;
    }
    if (!K) { out[KEYNAME] = { type: 'object', properties: {} }; why.add('schema'); say('schema: added, it was missing'); }
    else {
      let s = t[K];
      if (faults(s).length) { why.add('schema'); s = repair(s, '', say); if (typeof s.$schema === 'string' && !/2020-12/.test(s.$schema)) delete s.$schema; }
      if (!isObj(s)) s = {};
      if (parts(s).some(x => isObj(x.properties) && Object.keys(x.properties).some(k => !KEY.test(k)))) { why.add('parameter'); s = renameKeys(s, say); }
      if (UNIONS.some(u => Array.isArray(s[u]))) { why.add('union'); const r = flatten(s, say, warn); s = r.schema; if (r.rule) out.description = `${String(t.description || '').trim()} ${r.rule}`.trim(); }
      if (s.type !== 'object') { say('type: now "object"'); why.add('schema'); s = { ...s, type: 'object' }; }
      for (const f of faults(s)) warn(`${f.at} ${f.why}`);
      if (why.size) out[K] = s;
    }
    if (why.size) changes.push({ tool: String(t.name ?? `tool ${i + 1}`), ...(out.name !== t.name && { new_name: out.name }), why: [...why], did, ...(todo.length && { check_by_hand: todo }) });
    return out;
  });
  const old = Object.keys(names).sort((a, b) => b.length - a.length);
  if (old.length) {
    const re = new RegExp(`(?<![\\w.:/-])(${old.map(n => n.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')).join('|')})(?![\\w:/-]|\\.\\w)`, 'g');
    tools.forEach((t, i) => { if (typeof t.description === 'string') { const d = t.description.replace(re, n => names[n]); if (d !== t.description) tools[i] = { ...t, description: d }; } });
  }
  const fixed = Array.isArray(input) ? tools : box === input ? { ...input, tools } : box ? { ...input, result: { ...box, tools } } : tools[0];
  return { tools: list.length, refused: changes.length, changes, fixed };
}
