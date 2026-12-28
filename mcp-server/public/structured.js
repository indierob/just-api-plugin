// JSON outputs (output_config.format) and strict tools: what the Claude API refuses in a schema, and the same schema put right.
// Rules: https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules (and …/earlier-models), read on 27 December 2026.
// Messages: as people report them from the API. Where no report was found, the words are ours.
import { roomOf, waysOut } from './grammar.js';
import { cleanSchema, KNOWN, nameOf, SOFT } from './move.js';

const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x), own = (o, k) => Object.prototype.hasOwnProperty.call(o, k), prim = v => v === null || typeof v !== 'object';
const FORMATS = new Set(['date-time', 'time', 'date', 'duration', 'email', 'hostname', 'uri', 'ipv4', 'ipv6', 'uuid']);
const NUMBER = ['exclusiveMaximum', 'exclusiveMinimum', 'maximum', 'minimum', 'multipleOf'];
const LIST = ['additionalItems', 'contains', 'maxContains', 'maxItems', 'minContains', 'prefixItems', 'uniqueItems'];
const OBJECT = ['$comment', 'dependencies', 'dependentRequired', 'dependentSchemas', 'else', 'if', 'maxProperties', 'minProperties', 'patternProperties', 'propertyNames', 'then', 'unevaluatedProperties'];
const NOTES = new Set(['title', 'description', 'default', 'examples', 'deprecated', 'readOnly', 'writeOnly', '$comment', '$schema', '$id', '$anchor']), META = ['$schema', '$id', '$anchor', '$comment'];
const MAPS = ['properties', '$defs', 'definitions', 'patternProperties', 'dependentSchemas'], LISTS = ['anyOf', 'allOf', 'oneOf', 'prefixItems'], ONE = ['items', 'additionalProperties', 'not', 'if', 'then', 'else', 'contains', 'propertyNames'];
const typeOf = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v), fits = (v, t) => t === typeOf(v) || (t === 'number' && typeof v === 'number') || (t === 'integer' && Number.isInteger(v));
const types = s => (s.type === undefined ? [] : [].concat(s.type)), same = (a, b) => JSON.stringify(a) === JSON.stringify(b), short = (v, n = 80) => { const t = JSON.stringify(v) ?? ''; return t.length > n ? `${t.slice(0, n)}…` : t; };
const children = s => [...MAPS.flatMap(k => (isObj(s[k]) ? Object.entries(s[k]).map(([n, x]) => [`${k}.${n}`, x, k]) : [])), ...LISTS.flatMap(k => (Array.isArray(s[k]) ? s[k].map((x, i) => [`${k}[${i}]`, x, k]) : [])), ...ONE.flatMap(k => (isObj(s[k]) ? [[k, s[k], k]] : []))];
const join = (at, k) => (at ? `${at}.${k}` : k);

// '#/$defs/Order' -> that schema. A definition that sits deeper than the root is found by its name.
function find(ref, root) {
  if (ref === '#') return root;
  const path = ref.slice(2).split('/').map(x => decodeURIComponent(x.replace(/%(?![0-9a-f]{2})/gi, '%25')).replace(/~1/g, '/').replace(/~0/g, '~'));
  return ref.startsWith('#/') ? path.reduce((a, k) => (a !== null && typeof a === 'object' && own(a, k) ? a[k] : undefined), root) : undefined;
}
function hidden(ref, root) {
  const name = /^#\/(?:\$defs|definitions)\/([^/]+)$/.exec(ref)?.[1], hits = [];
  const look = s => { if (!isObj(s)) return; for (const k of ['$defs', 'definitions']) if (isObj(s[k]) && own(s[k], name)) hits.push(s[k][name]); for (const [, x] of children(s)) look(x); };
  if (name) look(root);
  return hits.length && hits.every(h => same(h, hits[0])) ? hits[0] : undefined;
}
const refsIn = (s, out = new Set()) => { if (isObj(s)) { if (typeof s.$ref === 'string') out.add(s.$ref); for (const [, x] of children(s)) refsIn(x, out); } return out; };
// The definitions that lead back to themselves: ['#/$defs/Node', '#/$defs/Node'].
function cycle(root) {
  const done = new Set();
  const go = (ref, path) => {
    if (path.includes(ref)) return [...path.slice(path.indexOf(ref)), ref];
    if (done.has(ref)) return null;
    const x = ref === '#' ? null : find(ref, root) ?? hidden(ref, root);
    for (const next of isObj(x) ? refsIn(x) : []) { const c = go(next, [...path, ref]); if (c) return c; }
    done.add(ref); return null;
  };
  for (const ref of refsIn(root)) { const c = go(ref, []); if (c) return c; }
  return null;
}
const defName = ref => (ref === '#' ? 'the schema itself' : decodeURIComponent(ref.split('/').pop().replace(/%(?![0-9a-f]{2})/gi, '%25')));

export function badPattern(p) { // What the supported part of regular expressions leaves out, or null
  if (typeof p !== 'string') return null;
  const x = p.replace(/\\\\/g, '__'), bare = x.replace(/\[(?:\\.|[^\]\\])*\]/g, 'c');
  if (/\\[1-9]|\\k</.test(bare)) return 'Backreferences are not supported';
  if (/\(\?<?[=!]/.test(bare)) return 'Lookahead and lookbehind are not supported';
  if (/\\[bB]/.test(bare)) return 'Word boundaries are not supported';
  if (/\(\?(?!:)/.test(bare)) return 'only plain groups and (?:…) are supported';
  if (/[).]\{\d+(,\d*)?\}/.test(bare.replace(/\\[).]/g, 'c'))) return 'Cannot apply a range quantifier to this regex';
  if ([...bare.matchAll(/\{(\d+)(?:,(\d*))?\}/g)].some(m => +m[1] > 256 || +(m[2] || 0) > 256)) return 'pattern is too complex for structured output';
  return null;
}

// Every place where the API answers with a 400. model: the model in the request; strict: the schema belongs to a strict tool.
export function outputFaults(schema, { model = 'claude-opus-5-6' } = {}) {
  const later = !/-5-5$|-5-[012]$|-5$|-[1-4](-\d+)?$|preview/.test(nameOf(model) || 'opus-5-6'), out = [], notes = [], count = { optional: 0, unions: 0 };
  const no = (at, message) => out.push({ at: at || 'the schema', message }), note = (at, text) => notes.push({ at: at || 'the schema', text });
  const walk = (s, at, inDefs) => {
    if (s === true || (isObj(s) && !Object.keys(s).length)) return no(at, 'Empty schema ({}) that accepts any JSON value is not supported. Please specify a concrete type.');
    if (!isObj(s)) return no(at, 'Invalid schema: Schema type is missing');
    const keys = Object.keys(s), t = types(s), main = t.find(x => x !== 'null') || t[0], union = ['anyOf', 'oneOf', 'allOf'].find(k => Array.isArray(s[k]));
    const odd = keys.filter(k => !KNOWN.has(k)), hard = later ? odd.filter(k => !SOFT.has(k)) : [], soft = odd.filter(k => SOFT.has(k) && (t.includes('object') || s.anyOf || s.$ref));
    if (hard.length) no(at, `Unsupported schema keyword${hard.length > 1 ? 's' : ''}: ${hard.join(', ')}`);
    for (const k of soft) no(at, `For ${s.anyOf ? 'anyOf' : s.$ref ? '$ref' : "'object' type"}, ${k} is not supported`);
    if (typeof s.$ref === 'string') {
      if (!s.$ref.startsWith('#')) no(at, 'External schema references are not supported');
      else if (find(s.$ref, schema) === undefined) no(at, `Invalid schema: Reference to non-existent definition: ${s.$ref}`);
      else if (s.$ref === '#' && !inDefs) note(at, 'The schema refers to itself. The API takes this and Claude still cannot nest a value here.');
    } else if (Array.isArray(s.oneOf)) no(at, "Schema type 'oneOf' is not supported");
    else if (Array.isArray(s.anyOf)) for (const k of keys.filter(x => x !== 'anyOf' && !NOTES.has(x) && (KNOWN.has(x) || (!later && !SOFT.has(x))))) no(at, `For 'anyOf', '${k}' is not supported`);
    else if (Array.isArray(s.allOf)) {
      if (s.allOf.length > 1 && s.allOf.some(x => isObj(x) && (x.$ref || x.anyOf || x.allOf))) no(at, 'allOf with two or more schemas is not supported when one of them contains $ref, anyOf or allOf');
      const all = s.allOf.filter(isObj).map(types).filter(x => x.length); if (all.length > 1 && !all[0].some(x => all.every(y => y.includes(x)))) no(at, 'allOf with schemas that conflict is not supported');
    } else if (own(s, 'enum') || own(s, 'const')) {
      const v = own(s, 'enum') ? s.enum : [s.const];
      if (!Array.isArray(v) || !v.length) no(at, 'Invalid schema: Enum must be a non-empty array');
      else if (!v.every(prim)) no(at, own(s, 'enum') ? 'enum with objects or lists as values is not supported' : "Schema type 'const - complex' is not supported");
      else if (t.length) { const bad = Array.isArray(s.type) ? v.find(x => x !== null) ?? v[0] : v.find(x => !fits(x, s.type)); if (bad !== undefined && (Array.isArray(s.type) || !fits(bad, s.type))) no(at, `Invalid schema: Enum value ${typeof bad === 'string' ? `'${bad}'` : bad} does not match declared type '${Array.isArray(s.type) ? `[${s.type.map(x => `'${x}'`).join(', ')}]` : s.type}'`); }
    } else if (!t.length) no(at, `Invalid schema: Schema type is missing for schema: ${short(s, 60)}`);
    if (own(s, 'not')) no(at, "Schema keyword 'not' is not supported");
    const gone = (list, type) => { const k = list.filter(x => own(s, x)); if (k.length) no(at, k.length === 1 ? `For '${type}' type, property '${k[0]}' is not supported` : `For '${type}' type, properties ${k.join(', ')} are not supported`); };
    if (t.includes('object') && !union) {
      if (!own(s, 'additionalProperties')) no(at, "For 'object' type, 'additionalProperties' must be explicitly set to false");
      else if (s.additionalProperties !== false) no(at, `For 'object' type, 'additionalProperties: ${s.additionalProperties === true ? 'true' : 'object'}' is not supported. Please set 'additionalProperties' to false`);
      else if (!Object.keys(isObj(s.properties) ? s.properties : {}).length) note(at, 'This object lists no keys, so Claude can only return {}.');
      gone(OBJECT, 'object');
    }
    if (t.includes('array')) {
      if (Array.isArray(s.items)) no(at, "Invalid schema: Array types must be specified with a single object schema for 'items'.");
      if (s.minItems > 1) no(at, "For 'array' type, 'minItems' values other than 0 or 1 are not supported");
      gone(LIST, 'array');
    }
    if (t.some(x => x === 'integer' || x === 'number')) gone(NUMBER, main);
    if (t.includes('string')) {
      if (own(s, 'format') && !FORMATS.has(s.format)) no(at, `For 'string' type, format '${s.format}' is not supported`);
      const p = badPattern(s.pattern); if (p) no(at, `Unsupported regex feature in pattern field: ${p}`);
      if (own(s, 'minLength') || own(s, 'maxLength')) note(at, 'The API takes minLength and maxLength and does not enforce them.');
    }
    if (isObj(s.properties)) {
      const need = new Set(Array.isArray(s.required) ? s.required : []), names = Object.keys(s.properties), open = names.filter((n, i) => !need.has(n) && i < names.length - 1);
      for (const n of names) { const x = s.properties[n]; if (!need.has(n)) count.optional++; if (isObj(x) && (Array.isArray(x.type) || x.anyOf || x.oneOf)) count.unions++; }
      if (!later && open.length) note(at, `Not required: ${open.slice(0, 8).join(', ')}${open.length > 8 ? ` and ${open.length - 8} more` : ''}. This model writes the fields in the order of the schema. It can skip one of these and cannot go back, so a value can be lost.`);
    }
    for (const [k, x, kind] of children(s)) if (!(kind === 'additionalProperties' || ['not', 'if', 'then', 'else', 'contains', 'propertyNames', 'patternProperties', 'dependentSchemas', 'prefixItems'].includes(kind))) walk(x, join(at, k), inDefs || kind === '$defs' || kind === 'definitions');
  };
  walk(schema, '', false);
  const c = isObj(schema) && cycle(schema); if (c) no('', `Invalid schema: Circular reference detected in schema definitions: ${c.map(defName).join(' -> ')}`);
  return { refused: out, notes, ...count, later };
}
// The limits of Claude 5.5 and earlier are for a whole request: all strict tools and the output schema together.
export const LIMITS = { tools: 20, optional: 24, unions: 16, tools_5_6: 256 };
export function overLimit({ tools = 0, optional = 0, unions = 0 }, later = false) {
  const most = later ? LIMITS.tools_5_6 : LIMITS.tools, many = tools > most && `Too many strict tools (${tools}). The maximum number of strict tools supported is ${most}. Try reducing the number of tools marked as strict.`; if (later) return many ? [many] : [];
  return [many, optional > LIMITS.optional && `Schemas contains too many optional parameters (${optional}), which would make grammar compilation inefficient. Reduce the number of optional parameters in your tool schemas (limit: ${LIMITS.optional}).`,
    unions > LIMITS.unions && `Schemas contains too many parameters with union types (${unions} parameters with type arrays or anyOf). This causes exponential compilation cost. Reduce the number of nullable or union-typed parameters (limit: ${LIMITS.unions} parameters with unions).`].filter(Boolean);
}

const stop = t => (/[.!?:]$/.test(t.trim()) ? t.trim() : `${t.trim()}.`), tell = (s, ...say) => { const add = say.filter(Boolean); return add.length ? { ...s, description: [s.description && stop(String(s.description)), ...add].filter(Boolean).join(' ') } : s; };
// Claude Haiku 5.5 kept to “Never more than 3 items.” more often than to “At most 3 items.”, and always when the prompt said it too: https://just-api.ai/claude-structured-output-errors#limits
const listRange = (lo, hi, what) => (lo !== undefined && lo === hi ? `Exactly ${lo}${what}.` : hi === undefined ? `At least ${lo}${what}.` : lo === undefined ? `Never more than ${hi}${what}.` : `From ${lo} to ${hi}${what}, never more.`);
const promptLine = (at, lo, hi) => { const all = [...at.matchAll(/properties\.((?:(?!\.(?:properties\.|items|anyOf|\$defs))[^[])+)/g)], last = all.at(-1); if (!last) return null; return `${/items/.test(at.slice(last.index + last[0].length)) ? 'Each list in' : 'The field'} "${last[1]}" ${lo === hi ? 'must have exactly' : 'may have at most'} ${hi} item${hi === 1 ? '' : 's'}.`; };
const range = (lo, hi, what) => (lo !== undefined && lo === hi ? `Exactly ${lo}${what}.` : lo !== undefined && hi !== undefined ? `From ${lo} to ${hi}${what}.` : lo !== undefined ? `At least ${lo}${what}.` : hi !== undefined ? `At most ${hi}${what}.` : '');
const count = (n, w) => ` ${w}${n === 1 ? '' : 's'}`;
export const isMap = s => isObj(s) && types(s).includes('object') && !Object.keys(isObj(s.properties) ? s.properties : {}).length && s.additionalProperties !== false && !s.required?.length && !s.anyOf && !s.oneOf && !s.allOf;
const isAny = s => s === true || (isObj(s) && !['type', '$ref', 'anyOf', 'oneOf', 'allOf', 'enum', 'const', 'properties', 'items', 'prefixItems', 'not', 'if', 'additionalProperties', 'patternProperties', 'required'].some(k => own(s, k)) && !NUMBER.some(k => own(s, k)) && !['format', 'pattern', 'minLength', 'maxLength'].some(k => own(s, k)));

// {"anyOf": [{"required": ["a"]}, {"required": ["b"]}]} in words, or ''
const needs = s => { const list = s.anyOf || s.oneOf; return Array.isArray(list) && list.length && list.every(x => isObj(x) && Array.isArray(x.required) && Object.keys(x).every(k => k === 'required' || NOTES.has(k))) ? `Give at least one of these: ${list.map(x => x.required.join(' and ')).join('; ')}.` : ''; };
// Two schemas that must both hold, as one. null: they cannot be put together.
function merge(a, b, open) {
  a = open(a); b = open(b); if (!isObj(a) || !isObj(b)) return null;
  const o = { ...a };
  for (const k of Object.keys(b)) {
    if (!own(a, k) || same(a[k], b[k])) { o[k] = b[k]; continue; }
    if (k === 'type') { const t = types(a).flatMap(x => types(b).flatMap(y => (x === y ? [x] : (x === 'number' && y === 'integer') || (x === 'integer' && y === 'number') ? ['integer'] : []))); if (!t.length) return null; o.type = t.length > 1 ? [...new Set(t)] : t[0]; }
    else if (k === 'properties') { o.properties = { ...a.properties }; for (const [n, x] of Object.entries(b.properties)) { const m = own(a.properties, n) ? merge(a.properties[n], x, open) : x; if (!m) return null; o.properties[n] = m; } }
    else if (k === 'items') { const m = merge(a.items, b.items, open); if (!m) return null; o.items = m; }
    else if (k === 'required') o.required = [...new Set([...a.required, ...b.required])];
    else if (k === 'enum') { o.enum = a.enum.filter(x => b.enum.includes(x)); if (!o.enum.length) return null; }
    else if (['minimum', 'exclusiveMinimum', 'minItems', 'minLength', 'minProperties'].includes(k)) o[k] = Math.max(a[k], b[k]);
    else if (['maximum', 'exclusiveMaximum', 'maxItems', 'maxLength', 'maxProperties'].includes(k)) o[k] = Math.min(a[k], b[k]);
    else if (k === 'pattern' || k === '$also') o.$also = [...(a.$also || []), ...(k === 'pattern' ? [b.pattern] : b.$also)];
    else if (k === 'uniqueItems') o.uniqueItems = true;
    else if (k === 'description') o.description = `${stop(a.description)} ${b.description}`;
    else if (k === 'additionalProperties') o[k] = a[k] === false || b[k] === false ? false : isObj(a[k]) ? a[k] : b[k];
    else if (!NOTES.has(k)) return null;
  }
  for (const x of [a, b]) if (x.additionalProperties === false && isObj(x.properties) && isObj(o.properties)) { // A closed object leaves out what the other one lists, unless that is required.
    const keep = Object.fromEntries(Object.entries(o.properties).filter(([n]) => own(x.properties, n))); if ((o.required || []).every(n => own(keep, n) || !own(o.properties, n))) o.properties = keep;
  }
  if (own(o, 'const') && Array.isArray(o.enum)) { if (!o.enum.includes(o.const)) return null; delete o.enum; }
  return o;
}

// The same schema in the part of JSON Schema that structured outputs take.
export function fixOutput(input, { tool = false } = {}) {
  if (!isObj(input)) throw new Error('This is not a JSON schema: a schema is an object such as {"type": "object", "properties": …}.');
  let size = 0; const measure = v => { if (++size > 2e5) throw new Error('This schema is too large to read.'); if (v && typeof v === 'object') for (const k in v) measure(v[k]); }; measure(input);
  const gone = new Set(), root = cleanSchema(input, gone), changes = [], check = [], unpack = [], prompt = [], by_hand = [], loop = cycle(root) || (refsIn(root).has('#') ? ['#'] : null);
  const did = (at, what) => changes.push({ at: at || 'the schema', what }), hand = (at, what) => { if (!by_hand.some(x => x.what === what)) by_hand.push({ at: at || 'the schema', what }); }, later = (at, rule) => check.push({ at: at || 'the schema', rule });
  if (gone.size) did('', `${[...gone].map(k => `"${k}"`).join(', ')}: removed, not part of JSON Schema${gone.has('nullable') ? '. "nullable" is now null as a type' : ''}`);
  if (loop) hand('', `${loop.map(defName).join(' -> ')} leads back to itself. Return a flat list instead, in which each item names its parent.`);
  const looped = new Set(loop ? [...refsIn(root)].filter(r => { const seen = new Set(), go = x => { if (seen.has(x)) return false; seen.add(x); const d = find(x, root) ?? hidden(x, root); return isObj(d) && [...refsIn(d)].some(y => y === r || go(y)); }; return r === '#' || go(r); }) : []);
  const open = s => { let n = 0; while (isObj(s) && typeof s.$ref === 'string' && n++ < 20) { if (looped.has(s.$ref)) return null; const x = find(s.$ref, root) ?? hidden(s.$ref, root); if (!isObj(x)) return null; const { $ref, ...rest } = s; s = { ...x, ...rest }; } return s; };
  const rootDefs = { ...(isObj(root.definitions) ? root.definitions : {}), ...(isObj(root.$defs) ? root.$defs : {}) }, inlineAll = !!(root.anyOf || root.oneOf) && !loop;

  let made = 0; // A definition written out in many places can grow without end.
  const fix = (s, at) => {
    if (++made > 3e4) throw new Error('This schema becomes too large once its definitions are written out. Use fewer definitions inside each other.');
    if (s === false) { hand(at, 'false allows no value at all. Leave this property out.'); return s; }
    if (isAny(s)) { did(at, 'took any value, now a text that holds JSON'); unpack.push({ at: at || 'the schema', how: 'json' }); const { default: d, $schema, $id, $anchor, $comment, ...rest } = isObj(s) ? s : {}; return tell({ type: 'string', ...rest }, 'Any JSON value, written as JSON text.'); }
    if (!isObj(s)) { hand(at, 'is not a schema'); return s; }
    let o = { ...s }; const say = [], rule = (text, note = text) => { say.push(text); later(at, note); };
    for (const k of META) if (own(o, k)) { if (k === '$comment') did(at, '"$comment": removed'); delete o[k]; }
    if (at) for (const k of ['$defs', 'definitions']) if (isObj(o[k])) delete o[k]; // Found again by name where they are used.
    if (typeof o.$ref === 'string') {
      const target = o.$ref.startsWith('#') ? find(o.$ref, root) ?? hidden(o.$ref, root) : undefined, more = Object.keys(o).filter(k => k !== '$ref' && !NOTES.has(k));
      if (!isObj(target)) { hand(at, `"$ref": ${short(o.$ref)} leads nowhere in this schema. Put the definition into "$defs".`); return o; }
      if (looped.has(o.$ref)) return { $ref: o.$ref.replace('#/definitions/', '#/$defs/'), ...(o.description && { description: o.description }) };
      const named = /^#\/(\$defs|definitions)\/([^/]+)$/.test(o.$ref) && find(o.$ref, root) !== undefined;
      if (named && !more.length && !inlineAll) { const { default: d, examples, title, ...rest } = o; return tell({ ...rest, $ref: o.$ref.replace('#/definitions/', '#/$defs/') }, own(o, 'default') && d !== null && `Default: ${short(d)}.`); }
      const m = more.length ? merge({ ...target }, Object.fromEntries(Object.entries(o).filter(([k]) => k !== '$ref')), open) : open(o);
      if (!m) { hand(at, `"$ref": ${short(o.$ref)} and the keywords next to it cannot be put together`); return o; }
      if (!inlineAll) did(at, `"$ref": ${defName(o.$ref)} is now written out here${named ? `, together with ${more.join(', ')}` : ''}`);
      return fix(m, at);
    }
    if (Array.isArray(o.oneOf)) {
      if (o.oneOf.length === 1) { const { oneOf, discriminator, ...rest } = o, m = merge(rest, oneOf[0], open); if (m) return fix(m, at); }
      if (o.anyOf) { hand(at, 'has both anyOf and oneOf'); return o; }
      o = Object.fromEntries(Object.entries(o).map(([k, v]) => (k === 'oneOf' ? ['anyOf', v] : [k, v]))); did(at, '"oneOf" is now "anyOf"');
    }
    if (Array.isArray(o.allOf)) {
      const { allOf, ...rest } = o; let m = rest;
      const plain = allOf.filter(x => !(isObj(x) && (own(x, 'if') || own(x, 'not') || needs(x)) && !own(x, 'properties') && !own(x, '$ref')));
      for (const x of plain) m = m && merge(m, x, open);
      if (!m) { hand(at, 'the parts of "allOf" cannot be put together'); return o; }
      for (const x of allOf) if (!plain.includes(x)) { const t = needs(x); say.push(t || `Also holds: ${short(x, 300)}.`); later(at, t || `the rule ${short(x, 120)}`); did(at, 'a rule inside "allOf" is now a sentence in the description'); }
      did(at, allOf.length === 1 ? 'the single part of "allOf" is now written out here' : 'the parts of "allOf" are now one schema'); return fix(tell(m, ...say), at);
    }
    for (const k of ['not', 'if', 'then', 'else', 'dependentRequired', 'dependentSchemas', 'dependencies', 'unevaluatedProperties', 'unevaluatedItems', 'contains', 'minContains', 'maxContains']) if (own(o, k)) {
      if (!(k.startsWith('uneval') || ['then', 'else', 'minContains', 'maxContains'].includes(k))) {
        const v = k === 'if' ? { if: o.if, ...(own(o, 'then') && { then: o.then }), ...(own(o, 'else') && { else: o.else }) } : { [k]: o[k] };
        rule(k === 'dependentRequired' && isObj(o[k]) ? Object.entries(o[k]).map(([a, b]) => `If ${a} is given, ${[].concat(b).join(' and ')} must be given too.`).join(' ') : `Also holds: ${short(v, 300)}.`, `the rule ${short(v, 120)}`); did(at, `"${k}": now a sentence in the description`);
      } delete o[k];
    }
    if (Array.isArray(o.anyOf)) {
      const base = Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'anyOf' && !NOTES.has(k) && k !== 'discriminator' && k !== '$defs' && k !== 'definitions')), notes = Object.fromEntries(Object.entries(o).filter(([k]) => NOTES.has(k)));
      const t = needs(o);
      if (t && Object.keys(base).length) { did(at, '"anyOf" with lists of required names: now a sentence in the description'); later(at, t); return fix(tell({ ...base, ...notes }, ...say, t), at); }
      const spread = (x, n = 0) => { if (!isObj(x) || !Array.isArray(x.anyOf || x.oneOf) || n > 40) return [x]; const { anyOf, oneOf, discriminator, ...rest } = x, bare = Object.keys(rest).every(k => NOTES.has(k)); return (anyOf || oneOf).flatMap(y => { const m = bare ? y : merge(rest, y, open); return m ? spread(m, n + 1) : []; }); };
      let list = o.anyOf.flatMap(x => spread(x));
      if (Object.keys(base).length) {
        list = o.anyOf.flatMap(x => spread(x)).map(x => merge(base, x, open)).flatMap(x => (x ? spread(x) : [x])); const lost = list.filter(x => !x).length;
        if (lost === list.length) { hand(at, 'the keywords next to "anyOf" fit none of its variants'); return o; }
        list = list.filter(Boolean); did(at, `${Object.keys(base).map(k => `"${k}"`).join(', ')} next to "anyOf": now inside each variant${lost ? `; ${lost} variant${lost > 1 ? 's' : ''} that could never hold ${lost > 1 ? 'are' : 'is'} gone` : ''}`);
      }
      list = list.map((x, i) => fix(x, join(at, `anyOf[${i}]`))).flatMap(x => (isObj(x) && x.anyOf && Object.keys(x).length === 1 ? x.anyOf : [x])).filter((x, i, a) => a.findIndex(y => same(x, y)) === i);
      const kept = notes; return tell(list.length === 1 ? { ...list[0], ...kept } : { anyOf: list, ...kept }, ...say);
    }
    if (!own(o, 'type') && !own(o, 'enum') && !own(o, 'const')) {
      const t = isObj(o.properties) || own(o, 'required') || own(o, 'additionalProperties') || own(o, 'patternProperties') ? 'object' : own(o, 'items') || own(o, 'prefixItems') ? 'array' : NUMBER.some(k => own(o, k)) ? 'number' : 'string';
      o = { type: t, ...o }; did(at, `"type": "${t}" added`);
    }
    if (own(o, 'enum') || own(o, 'const')) {
      const all = own(o, 'const') ? [o.const] : [].concat(o.enum), v = types(o).length ? all.filter(x => types(o).some(t => fits(x, t))) : all;
      if (!all.every(prim)) { hand(at, `${own(o, 'const') ? '"const"' : '"enum"'} holds an object or a list. Describe it with "properties" or "items" instead.`); return o; }
      const keep = v.length ? v : all;
      if (!keep.length) { hand(at, '"enum" is empty: it allows no value'); return o; }
      const { type, enum: e, const: c, format, pattern, minLength, maxLength, ...rest } = o; for (const k of NUMBER) delete rest[k];
      if (Array.isArray(type) || keep.length < all.length || !v.length) did(at, Array.isArray(type) ? `"type": ${short(type)} next to "enum": removed, the values say it all${type.includes('null') && !keep.includes(null) ? '. null is not among the values, so Claude cannot return it: add it if you need it' : ''}` : v.length ? `values that are not of type ${type}: removed from "enum"` : `"type": "${type}" fits none of the values: removed`);
      return tell({ ...(!Array.isArray(type) && type && v.length && { type }), ...(own(o, 'const') ? { const: c } : { enum: keep }), ...rest }, ...say);
    }
    const t = types(o);
    if (t.includes('object') && isObj(o.properties) && t.length > 1 && !(t.length === 2 && t.includes('null'))) { did(at, `"type": ${short(o.type)}: now one variant for each type`); const { type, title, description, default: d, ...rest } = o; return fix({ anyOf: t.map(x => (x === 'object' ? { type: x, ...rest } : { type: x })), ...(title && { title }), ...(description && { description }) }, at); }
    for (const [mine, words] of [[t.includes('object'), ['properties', 'required', ...OBJECT]], [t.includes('array'), ['items', 'minItems', ...LIST]], [t.includes('string'), ['pattern', '$also', 'minLength', 'maxLength']], [t.includes('number') || t.includes('integer'), NUMBER], [t.includes('object'), ['additionalProperties']]]) if (!mine) for (const k of words) delete o[k];
    if (t.some(x => x === 'number' || x === 'integer')) {
      for (const k of NUMBER) if (Math.abs(o[k]) >= Number.MAX_SAFE_INTEGER) { delete o[k]; did(at, `"${k}": removed, it only names the largest number JavaScript holds`); } // Zod adds these to every whole number.
      if (!t.includes('number')) for (const [ex, lim, step] of [['exclusiveMinimum', 'minimum', 1], ['exclusiveMaximum', 'maximum', -1]]) if (Number.isInteger(o[ex]) && !own(o, lim)) { o[lim] = o[ex] + step; delete o[ex]; }
      const had = NUMBER.filter(k => own(o, k)), n = k => (typeof o[k] === 'number' ? o[k] : undefined);
      const text = [range(n('minimum'), n('maximum'), ''), n('exclusiveMinimum') !== undefined && `More than ${o.exclusiveMinimum}.`, n('exclusiveMaximum') !== undefined && `Less than ${o.exclusiveMaximum}.`, n('multipleOf') !== undefined && `A multiple of ${o.multipleOf}.`].filter(Boolean).join(' ');
      if (had.length) { if (text) rule(text); did(at, `${had.map(k => `"${k}"`).join(', ')}: now a sentence in the description`); for (const k of had) delete o[k]; }
      if (own(o, 'format') && !t.includes('string')) delete o.format;
    }
    if (t.includes('string')) {
      if (own(o, 'format') && !FORMATS.has(o.format)) { rule(`Format: ${o.format}.`); did(at, `"format": "${o.format}": now a sentence in the description`); delete o.format; }
      for (const p of o.$also || []) { rule(`Must also match the regular expression ${p}`, `the pattern ${short(p)}`); did(at, 'the second "pattern": now a sentence in the description'); } delete o.$also;
      const p = badPattern(o.pattern); if (p) { rule(`Must match the regular expression ${o.pattern}`, `the pattern ${short(o.pattern)}`); did(at, `"pattern": now a sentence in the description (${p})`); delete o.pattern; }
      const len = range(o.minLength, o.maxLength, count(o.maxLength ?? o.minLength, 'character')); if (len) later(at, len);
    }
    if (t.includes('array')) {
      if (Array.isArray(o.items)) { o.prefixItems = o.items; o.items = o.additionalItems; if (!isObj(o.items)) delete o.items; }
      if (Array.isArray(o.prefixItems) && o.prefixItems.length) {
        const kinds = [...o.prefixItems, ...(isObj(o.items) ? [o.items] : [])], uniq = kinds.filter((x, i) => kinds.findIndex(y => same(x, y)) === i), n = o.prefixItems.length;
        rule(`${isObj(o.items) ? `At least ${n}` : `Exactly ${n}`} items, in this order: ${o.prefixItems.map((x, i) => `${i + 1}. ${x?.title || x?.description || types(open(x) || {}).join(' or ') || 'value'}`).join(', ')}.`); did(at, 'a list with a fixed order of items: the order is now a sentence in the description');
        o.items = uniq.length > 1 ? { anyOf: uniq } : uniq[0]; delete o.minItems; delete o.maxItems;
      } delete o.prefixItems; delete o.additionalItems;
      const lo = o.minItems > 1 ? o.minItems : undefined, hi = o.maxItems, from = lo ?? (hi !== undefined && o.minItems === 1 ? 1 : undefined), text = from === undefined && hi === undefined ? '' : listRange(from, hi, count(hi ?? lo, 'item'));
      if (hi !== undefined) { const line = promptLine(at, lo, hi); if (line && !prompt.includes(line)) prompt.push(line); }
      if (lo !== undefined || hi !== undefined) { rule(text); did(at, `${[lo !== undefined && '"minItems"', hi !== undefined && '"maxItems"'].filter(Boolean).join(', ')}: now a sentence in the description`); delete o.maxItems; if (lo !== undefined) o.minItems = 1; }
      if (own(o, 'uniqueItems')) { if (o.uniqueItems) { rule('No item twice.'); did(at, '"uniqueItems": now a sentence in the description'); } else did(at, '"uniqueItems": removed'); delete o.uniqueItems; }
      if (own(o, 'items')) o.items = fix(o.items, join(at, 'items')); // Without "items" the API takes the list as it is.
    }
    if (t.includes('object')) {
      if (isMap(o)) {
        const patterns = isObj(o.patternProperties) ? Object.entries(o.patternProperties) : [], value = patterns[0]?.[1] ?? (isObj(o.additionalProperties) ? o.additionalProperties : {}), { type, properties, required, additionalProperties, patternProperties, propertyNames, minProperties, maxProperties, default: d, ...rest } = o;
        const key = fix(isObj(propertyNames) ? { type: 'string', ...propertyNames } : { type: 'string', ...(patterns.length === 1 && { pattern: patterns[0][0] }) }, join(at, 'items.properties.key'));
        const n = range(minProperties, maxProperties, ' entries'); if (n) rule(n);
        did(at, 'an object with free keys: now a list of { key, value }'); unpack.push({ at: at || 'the schema', how: 'pairs' });
        return tell({ type: t.includes('null') ? ['array', 'null'] : 'array', items: { type: 'object', properties: { key, value: fix(value, join(at, 'items.properties.value')) }, required: ['key', 'value'], additionalProperties: false }, ...rest }, 'One entry for each key.', ...say);
      }
      if (own(o, 'propertyNames')) { did(at, '"propertyNames": removed, Claude returns only the keys that are listed'); delete o.propertyNames; }
      const free = o.additionalProperties, props = isObj(o.properties) ? { ...o.properties } : {};
      for (const n of Array.isArray(o.required) ? o.required : []) if (!own(props, n) && typeof n === 'string') { const x = unlisted(o, n); if (x) { props[n] = x; did(at, `"${n}" is required and was not in "properties": added`); } }
      if (free !== false) did(at, free === undefined ? '"additionalProperties": false added' : '"additionalProperties" is now false: Claude returns only the keys that are listed');
      if (isObj(free) || free === true) later(at, 'keys that are not listed cannot come back any more');
      const n = range(o.minProperties, o.maxProperties, ' keys'); if (n) { rule(n); did(at, '"minProperties" or "maxProperties": now a sentence in the description'); }
      if (own(o, 'patternProperties')) { did(at, '"patternProperties": removed, Claude returns only the keys that are listed'); later(at, 'keys by pattern cannot come back any more'); }
      for (const k of ['minProperties', 'maxProperties', 'patternProperties']) delete o[k];
      for (const [n, x] of Object.entries(props)) if (x === false && !(o.required || []).includes(n)) { delete props[n]; did(join(at, `properties.${n}`), 'removed: it allowed no value'); }
      o.properties = Object.fromEntries(Object.entries(props).map(([n, x]) => [n, fix(x, join(at, `properties.${n}`))]));
      const need = Array.isArray(o.required) ? o.required.filter(n => own(props, n)) : null; if (need && need.length < o.required.length) did(at, `"required" named ${o.required.filter(n => !own(props, n)).map(n => `"${n}"`).join(', ')}, not in "properties": removed`); if (need) o.required = need;
      o.additionalProperties = false;
    }
    return tell(o, ...say);
  };

  let { $defs, definitions, ...top } = root;
  // The input of a tool is always an object. Without parameters it is an empty one, and one that takes any key cannot be strict.
  if (tool && (isMap(top) || !Object.keys(top).length)) {
    if (isObj(top.additionalProperties) || top.additionalProperties === true || isObj(top.patternProperties)) { hand('', 'This tool takes any key. A strict tool cannot, so leave "strict" out here.'); return { schema: input, changes: [], check, prompt, unpack, by_hand, refused: outputFaults(input).refused }; }
    top = { ...top, type: 'object', properties: {}, additionalProperties: false }; did('', 'no parameters: now an empty object that is closed'); return { schema: top, changes, check, prompt, unpack, by_hand, refused: outputFaults(top).refused };
  }
  top = fix(top, '');
  if (Array.isArray(top.type) && top.type.includes('object')) { top.type = 'object'; did('', 'the whole answer is always an object, never null'); }
  const defs = {}, wanted = [...refsIn(top)];
  for (let ref; (ref = wanted.shift()); ) { const n = /^#\/\$defs\/([^/]+)$/.exec(ref)?.[1], name = n && decodeURIComponent(n.replace(/%(?![0-9a-f]{2})/gi, '%25')).replace(/~1/g, '/').replace(/~0/g, '~'); if (name === undefined || own(defs, name) || !own(rootDefs, name)) continue; defs[name] = fix(rootDefs[name], `$defs.${name}`); wanted.push(...refsIn(defs[name])); }
  const schema = Object.keys(defs).length ? { ...top, $defs: defs } : top;
  return { schema, changes, check, prompt, unpack, by_hand, refused: outputFaults(schema).refused };
}

// The schema of a key that "properties" does not list, or null when the object is closed.
function unlisted(s, name) {
  for (const [p, x] of Object.entries(isObj(s.patternProperties) ? s.patternProperties : {})) { try { if (new RegExp(p, 'u').test(name)) return isObj(x) ? x : {}; } catch { /* not a pattern JavaScript reads */ } }
  return isObj(s.additionalProperties) ? s.additionalProperties : s.additionalProperties === false ? null : {};
}
// Takes an answer that fits the corrected schema back to the shape of the original: lists of { key, value } become objects, JSON texts become values.
export function restore(value, original, root = original, depth = 0) {
  if (depth > 60) return value;
  let s = original; for (let n = 0; isObj(s) && typeof s.$ref === 'string' && n < 20; n++) s = find(s.$ref, root) ?? hidden(s.$ref, root);
  const next = (v, x) => restore(v, x, root, depth + 1);
  if (isAny(s)) { if (typeof value !== 'string') return value; try { return JSON.parse(value); } catch { return value; } }
  if (!isObj(s)) return value;
  if (Array.isArray(s.allOf)) return s.allOf.reduce((v, x) => next(v, x), next(value, (({ allOf, ...rest }) => (Object.keys(rest).some(k => !NOTES.has(k)) ? rest : false))(s)));
  const list = s.anyOf || s.oneOf;
  if (Array.isArray(list) && (s.properties || needs(s))) { const { anyOf, oneOf, ...rest } = s; value = next(value, rest); }
  if (Array.isArray(list) && !needs(s)) for (const x of list) { let y = x; for (let n = 0; isObj(y) && typeof y.$ref === 'string' && n < 20; n++) y = find(y.$ref, root) ?? hidden(y.$ref, root); if (isObj(y) && fitsShape(value, y, root)) return next(value, y); }
  if (Array.isArray(value)) {
    if (isMap(s)) { const x = Object.values(isObj(s.patternProperties) ? s.patternProperties : {})[0] ?? (isObj(s.additionalProperties) ? s.additionalProperties : true); return Object.fromEntries(value.filter(isObj).map(e => [e.key, next(e.value, x)])); }
    return isObj(s.items) || s.items === true ? value.map(v => next(v, s.items)) : value;
  }
  if (isObj(value) && (isObj(s.properties) || s.required)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, next(v, own(s.properties || {}, k) ? s.properties[k] : unlisted(s, k) ?? false)]));
  return value;
}
function fitsShape(v, s, root, n = 0) {
  if (isObj(s) && typeof s.$ref === 'string' && n < 20) return fitsShape(v, find(s.$ref, root) ?? hidden(s.$ref, root), root, n + 1);
  if (isAny(s)) return typeof v === 'string'; if (!isObj(s)) return false;
  const list = s.anyOf || s.oneOf; if (Array.isArray(list) && n < 20 && !list.some(x => fitsShape(v, x, root, n + 1))) return false;
  if (Array.isArray(s.allOf) && n < 20 && !s.allOf.every(x => fitsShape(v, x, root, n + 1))) return false;
  if (isMap(s)) return Array.isArray(v) && v.every(e => isObj(e) && Object.keys(e).sort().join() === 'key,value');
  if (own(s, 'const')) return same(v, s.const); if (Array.isArray(s.enum)) return s.enum.includes(v);
  if (isObj(v) && isObj(s.properties)) return Object.keys(v).every(k => own(s.properties, k)) && (s.required || []).every(k => own(v, k)) && Object.entries(s.properties).every(([k, x]) => !own(v, k) || !isObj(x) || (!own(x, 'const') && !Array.isArray(x.enum)) || (own(x, 'const') ? same(x.const, v[k]) : x.enum.includes(v[k])));
  return types(s).length ? types(s).some(t => fits(v, t)) : !!(list || s.allOf || !s.properties);
}

// Reads what people have at hand: a schema, output_config or output_format, a request, a strict tool, or a response_format written for OpenAI.
export function readOutput(x) {
  if (Array.isArray(x)) x = { tools: x };
  if (!isObj(x)) throw new Error('No JSON schema was found.');
  const found = [], add = (name, schema, put, tool) => { if (isObj(schema)) found.push({ name, schema, put, tool }); };
  const format = (f, name, put) => { if (isObj(f?.json_schema)) add(name, f.json_schema.schema, put); else if (isObj(f?.schema)) add(name, f.schema, put); };
  const claude = schema => ({ type: 'json_schema', schema });
  if (isObj(x.input_schema) || isObj(x.inputSchema) || (x.type === 'function' && (x.function || x.parameters))) x = { tools: [x], one: true };
  if (x.output_config?.format || x.output_format || x.response_format || x.text?.format || Array.isArray(x.tools)) {
    const body = structuredClone(x), one = body.one; delete body.one;
    for (const [f, k] of [[x.output_config?.format, 'output_config'], [x.output_format, 'output_format'], [x.response_format, 'response_format'], [x.text?.format, 'text']]) if (f) format(f, 'output_config.format.schema', s => { delete body.output_format; delete body.response_format; if (k === 'text') delete body.text; body.output_config = { ...body.output_config, format: claude(s) }; });
    (x.tools || []).forEach((t, i) => { const f = t?.function || t, k = ['input_schema', 'inputSchema', 'parameters'].find(n => isObj(f?.[n])); if (k && (t.strict || f.strict || one || !found.length && x.tools.length === 1)) add(`tools.${i}.custom`, f[k], s => { const { function: g, type, parameters, inputSchema, input_schema, strict, ...rest } = { ...t, ...f }; body.tools[i] = { ...rest, strict: true, input_schema: s }; }, f.name || `tools.${i}`); });
    if (found.length) return { found, result: () => (one ? body.tools[0] : body) };
    if (Array.isArray(x.tools)) throw new Error('None of these tools has "strict": true. The API checks only strict tools against these rules. For the others, use the tool checker.');
  }
  if (isObj(x.json_schema) || (x.type === 'json_schema' && isObj(x.schema)) || (isObj(x.schema) && !x.type && !x.properties)) { let out; format(x, 'output_config.format.schema', s => { out = claude(s); }); if (found.length) return { found, result: () => out }; }
  if (!['type', 'properties', '$ref', 'anyOf', 'oneOf', 'allOf', 'enum', 'const', '$defs', 'definitions', 'items'].some(k => own(x, k))) throw new Error('No JSON schema was found. Paste a schema, or a request with output_config.format.');
  let out; add('output_config.format.schema', x, s => { out = s; }); return { found, result: () => out };
}

// All of it: what is refused now, the corrected version in the shape that was pasted, and what to look after in your own code.
export function structured(input, { model = 'claude-opus-5-6', decide = false } = {}) {
  const { found, result } = readOutput(input), parts = [], schemas = new Map(), sum = { tools: 0, optional: 0, unions: 0 }, after = { tools: 0, optional: 0, unions: 0 };
  for (const f of found) {
    const now = outputFaults(f.schema, { model }), r = fixOutput(f.schema, { tool: f.name.startsWith('tools') }), then = outputFaults(r.schema, { model }), tool = f.name.startsWith('tools') ? 1 : 0;
    for (const [s, x] of [[sum, now], [after, then]]) { s.tools += tool; s.optional += x.optional; s.unions += x.unions; }
    const touched = now.refused.length > 0 || r.changes.length > 0; schemas.set(f, touched ? r.schema : f.schema); f.put(schemas.get(f));
    parts.push({ name: f.name, refused: now.refused, notes: then.notes, changes: r.changes, check: r.check, prompt: r.prompt, unpack: r.unpack, by_hand: r.by_hand, left: then.refused });
  }
  // How much room the grammar takes: https://just-api.ai/claude-compiled-grammar-too-large
  const inOne = pick => found.map((f, i) => ({ name: f.tool || 'output schema', tool: Boolean(f.tool), schema: pick(f, i) })), room = roomOf(inOne(f => f.schema), model), after_parts = inOne(f => schemas.get(f));
  const later = outputFaults({ type: 'string' }, { model }).later, fixed = structuredClone(result());
  // The same schema with every field required, for models that write the fields in the order of the schema
  let decided = null;
  if ((!later || decide) && after.optional) {
    const d = found.map(f => ({ f, ...decideFields(schemas.get(f)) })); d.forEach(x => x.f.put(x.schema));
    decided = { schema: result(), fields: d.flatMap(x => x.fields.map(y => ({ part: x.f.name, ...y }))), over: overLimit({ tools: after.tools, unions: d.reduce((a, x) => a + x.unions, 0) }), room: roomOf(inOne((f, i) => d[i].schema), model) };
  }
  return { model, parts, limits: overLimit(sum, later), limits_after: overLimit(after, later), counts: after, room, ways: waysOut(after_parts, model), earlier: later ? roomOf(after_parts, 'claude-haiku-5-5') : null, fixed, decided };
}

// Claude 5.5 and earlier write the fields of an output schema and of a strict tool in the order of the schema and cannot go back. An optional field that is passed over is lost,
// also when the request gives a value for it: https://just-api.ai/claude-structured-output-missing-fields. So: every field required, and a value that means "not given".
const mayBeNull = s => isObj(s) && (types(s).includes('null') || s.const === null || (Array.isArray(s.enum) && s.enum.includes(null) && !s.type) || [...(s.anyOf || []), ...(s.oneOf || [])].some(mayBeNull));
export function decideFields(input) {
  const schema = structuredClone(input), open = []; let unions = 0;
  const walk = (s, at) => {
    if (!isObj(s)) return;
    if (isObj(s.properties)) {
      const need = new Set(Array.isArray(s.required) ? s.required : []), names = Object.keys(s.properties);
      for (const n of names) { const x = s.properties[n]; if (Array.isArray(x?.type) || x?.anyOf || x?.oneOf) unions++; if (!need.has(n) && isObj(x)) open.push({ s, name: n, at: join(at, `properties.${n}`) }); }
      if (names.length) s.required = names;
    }
    for (const [k, x] of children(s)) walk(x, join(at, k));
  };
  walk(schema, '');
  const left = open.filter(o => !mayBeNull(o.s.properties[o.name])), all = unions + left.filter(o => !Array.isArray(o.s.properties[o.name].type) && !o.s.properties[o.name].anyOf).length <= LIMITS.unions, fields = [];
  for (const { s, name, at } of open) {
    const { default: d, description, title, ...x } = s.properties[name], keep = o => ({ ...(title && { title }), ...o }), has = d !== undefined && d !== null, t = types(x), done = (means, o) => { fields.push({ at, means, ...(has && { default: d }) }); s.properties[name] = tell({ ...keep(o), ...(description && { description }) }, means === 'null' && has ? `null if not given, the default is then ${short(d)}.` : `${means} if not given.`); };
    if (mayBeNull(s.properties[name])) done('null', x);
    else if (!all && has) done(short(d), x);
    else if (!all && x.type === 'string' && !x.enum && !x.format && !x.pattern && !own(x, 'const')) done('""', x);
    else if (!all && x.type === 'array') done('[]', x);
    else {
      if (!Array.isArray(x.type) && !x.anyOf) unions++;
      done('null', Array.isArray(x.anyOf) && !Object.keys(x).some(k => k !== 'anyOf') ? { anyOf: [...x.anyOf, { type: 'null' }] } : t.length && Object.keys(x).every(k => k === 'type') && !t.includes('object') ? { type: [...t, 'null'] } : { anyOf: [x, { type: 'null' }] });
    }
  }
  return { schema, fields, unions, over: overLimit({ unions }) };
}
