// "The compiled grammar is too large": how much room a schema takes in the grammar the Claude API builds from it, and how to make it fit.
// Anthropic does not publish the limit. We measured it on 28 December 2026 with about 1,000 schemas: https://just-api.ai/claude-compiled-grammar-too-large
import { nameOf } from './move.js';

const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x), DEFS = ['$defs', 'definitions'];
const target = r => (typeof r === 'string' ? r.match(/^#\/(?:\$defs|definitions)\/(.+)$/)?.[1] : null), defsOf = s => ({ ...s?.definitions, ...s?.$defs });
const choices = s => s.anyOf || s.oneOf || (Array.isArray(s.type) ? s.type : []), kids = s => [...choices(s), ...(s.allOf || []), ...(s.items ? [s.items] : []), ...Object.values(isObj(s.properties) ? s.properties : {})].filter(isObj);

// One plain field takes 1. A list 1.5 more (1 with minItems 1), a choice of types half for each type, a shared definition its own fields once and a half.
// Every different pattern takes a half, and some formats a lot, each once. Descriptions, names and the values of an enum take nothing.
export const FORMAT = { uri: 9.5, ipv6: 8.5, email: 3.5, uuid: 3.5, hostname: 0.5, ipv4: 0.5 };
export function weigh(schema, used = new Set(), defs = defsOf(schema)) {
  const inside = s => {
    if (!isObj(s)) return 0;
    if (s.$ref) { const n = target(s.$ref); if (!n || used.has(n) || !defs[n]) return 0; used.add(n); return 0.5 + inside(defs[n]); }
    const alt = choices(s), once = (k, n) => (n && !used.has(k) ? (used.add(k), n) : 0);
    return once(`pattern ${s.pattern}`, s.pattern ? 0.5 : 0) + once(`format ${s.format}`, FORMAT[s.format] || 0) + (alt.length > 1 ? alt.length / 2 : 0) + (s.items ? (s.minItems > 0 ? 1 : 1.5) : 0) + Object.keys(isObj(s.properties) ? s.properties : {}).length + kids(s).reduce((n, x) => n + inside(x), 0);
  };
  return inside(schema);
}
// In a strict tool, a choice between simple types takes nothing for a field at the top. Strict tools take 5 together and a half each besides their fields. A format counts once in the whole request.
const simple = t => typeof t === 'string' ? !['object', 'array'].includes(t) : isObj(t) && !t.$ref && !t.properties && !t.items;
const weighTool = (s, used) => weigh(s, used) - Object.values(isObj(s?.properties) ? s.properties : {}).reduce((n, x) => n + (isObj(x) && choices(x).length > 1 && choices(x).every(simple) ? choices(x).length / 2 : 0), 0);
const TOOLS = 5, TOOL = 0.5;
// How many values the answer could hold if every $ref were written out. The second limit counts these.
export function spread(schema) {
  const defs = defsOf(schema), go = (s, open) => {
    if (!isObj(s)) return 0;
    if (s.$ref) { const n = target(s.$ref); return !n || !defs[n] || open.includes(n) ? 1 : go(defs[n], [...open, n]); }
    const k = kids(s); return k.length ? k.reduce((n, x) => n + go(x, open), 0) : 1;
  };
  return go(schema, []);
}

// Fields that may be left out: a field behind n of them stands in the grammar 2^n times. All objects of a schema together may hold about 9,200 fields counted this way:
// 13 optional fields alone pass and 14 do not, 10 and then 8 required ones pass (9,215) and 9 and then 18 do not (9,727). Two objects count together.
export const MOST_COPIES = 9216;
export function crowded(schema) { // [] when it fits, otherwise the objects with optional fields, the largest first
  const all = [], look = (s, at) => {
    if (!isObj(s)) return;
    if (isObj(s.properties)) { let open = 0, copies = 0; const need = new Set(s.required || []), names = Object.keys(s.properties); for (const n of names) { copies += 2 ** open; if (!need.has(n)) open++; } all.push({ at: at || 'the schema', optional: open, copies, at_the_end: names.length - open + 2 ** open - 1 }); for (const n of names) look(s.properties[n], at ? `${at}.${n}` : n); }
    if (s.items) look(s.items, `${at}[]`); for (const x of [...choices(s), ...(s.allOf || [])]) look(x, at);
  };
  look(schema, ''); for (const [n, d] of Object.entries(defsOf(schema))) look(d, `$defs.${n}`);
  const sum = k => all.reduce((n, x) => n + x[k], 0), open = all.filter(x => x.optional).sort((a, b) => b.copies - a.copies); if (sum('copies') <= MOST_COPIES || !open.length) return [];
  const fits = sum('at_the_end') <= MOST_COPIES; return open.filter(x => x.copies >= open[0].copies / 4).map(x => ({ ...x, fits }));
}

// size: plain fields that fit in one request. Checked: 72 and 73 on Haiku 5.5, Opus 5.5, Sonnet 5.5, Opus 5, Sonnet 5, Opus 4.8; 73 on Fable 5.2; 68 and 69 on Haiku 4.5, Sonnet 4.6, Opus 4.6, Opus 4.7.
// tool: plain fields side by side in one strict tool. values: see spread().
export function room(model) {
  const id = nameOf(model) || String(model || '');
  if (/-5-6$/.test(id)) return { size: null, tool: null, values: 496 };
  return /-4(-[1-7])?$|-3/.test(id) ? { size: 68.5, tool: 34, values: 200 } : { size: 72, tool: 38, values: 215 };
}
export const TOO_LARGE = 'The compiled grammar is too large, which would cause performance issues. Simplify your tool schemas or reduce the number of strict tools.', TOO_COMPLEX = 'Schema is too complex.';

// parts: [{ name, schema, tool }] of one request. Strict tools and the output schema share the room.
export function roomOf(parts, model) {
  const r = room(model), shared = new Set(), once = () => { const u = new Set(shared); u.add = k => { if (/^(pattern|format) /.test(k)) shared.add(k); return Set.prototype.add.call(u, k); }; return u; };
  const each = parts.map(p => ({ ...p, weight: p.tool ? weighTool(p.schema, once()) + TOOL : weigh(p.schema, once()), fields: Object.keys(isObj(p.schema?.properties) ? p.schema.properties : {}).length, values: spread(p.schema) })), tools = each.filter(p => p.tool).length, sum = each.reduce((n, p) => n + p.weight, tools ? TOOLS : 0);
  const says = [];
  const full = r.size ? parts.flatMap(p => crowded(p.schema).map(x => ({ part: p.name, ...x }))) : [];
  if (r.size && sum > r.size) says.push(TOO_LARGE);
  else if (full.length || each.some(p => (p.tool && r.tool && p.fields > r.tool) || p.values > r.values)) says.push(TOO_COMPLEX);
  // At exactly the limit it went either way
  const edge = Boolean(!says.length && r.size && sum > r.size - 0.5);
  return { model, size: r.size, tool: r.tool, weight: sum, parts: each.map(({ name, tool, weight, fields, values }) => ({ name, tool: Boolean(tool), weight, fields, values })), refused: says, edge, crowded: full };
}

// What takes the room: every field at the top, the largest first. Something that several fields share is counted at the first of them.
export function sections(schema) {
  const used = new Set(), defs = defsOf(schema); let s = schema; while (isObj(s) && s.$ref && defs[target(s.$ref)]) s = defs[target(s.$ref)];
  return Object.entries(isObj(s?.properties) ? s.properties : {}).map(([name, x]) => ({ name, weight: 1 + weigh(x, used, defs) })).sort((a, b) => b.weight - a.weight);
}

const keep = (schema, defs) => { // only the definitions that this part needs
  const need = new Set(), look = s => { if (Array.isArray(s)) return s.forEach(look); if (!isObj(s)) return; const n = target(s.$ref); if (n && defs[n] && !need.has(n)) { need.add(n); look(defs[n]); } Object.values(s).forEach(look); };
  look(schema); return need.size ? { ...schema, $defs: Object.fromEntries(Object.keys(defs).filter(n => need.has(n)).map(n => [n, defs[n]])) } : schema;
};
const inDefs = s => JSON.parse(JSON.stringify(s).replaceAll('"#/definitions/', '"#/$defs/'));

// The same object written out in several places becomes one definition: nothing changes in the answer.
export function share(input) {
  const schema = inDefs(input), defs = defsOf(schema), seen = new Map(); for (const k of DEFS) delete schema[k];
  const strip = s => { const { description, title, ...x } = s; return x; }, key = s => JSON.stringify(strip(s));
  const look = (s, top) => { if (!isObj(s)) return; if (!top && isObj(s.properties) && Object.keys(s.properties).length > 1) { const k = key(s); seen.set(k, [...(seen.get(k) || []), s]); } kids(s).forEach(x => look(x, false)); };
  look(schema, true); Object.values(defs).forEach(d => look(d, true));
  const names = new Map(), changes = []; let i = 0;
  for (const [k, all] of [...seen].sort((a, b) => b[0].length - a[0].length)) if (all.length > 1) { let n; do n = `Shared${++i}`; while (defs[n]); names.set(k, n); }
  const swap = s => { // outermost first, so that a part inside a shared part goes with it
    if (!isObj(s)) return s; const n = isObj(s.properties) && names.get(key(s));
    if (n) { if (!defs[n]) { defs[n] = {}; defs[n] = inner(strip(s)); changes.push({ name: n, times: seen.get(key(s)).length, fields: Object.keys(s.properties) }); } return { ...(s.title && { title: s.title }), ...(s.description && { description: s.description }), $ref: `#/$defs/${n}` }; }
    return inner(s);
  };
  const inner = s => { const o = { ...s }; for (const k of ['anyOf', 'oneOf', 'allOf']) if (Array.isArray(o[k])) o[k] = o[k].map(swap); if (o.items) o.items = swap(o.items); if (isObj(o.properties)) o.properties = Object.fromEntries(Object.entries(o.properties).map(([k, x]) => [k, swap(x)])); return o; };
  const old = Object.keys(defs), out = inner(schema); for (const n of old) defs[n] = inner(defs[n]);
  return { schema: keep(out, defs), changes };
}

// Several smaller schemas in place of a large one. Each part keeps the shape of the whole, so the answers only have to be put together: join(parts).
export function split(input, model) {
  const { size, values: most } = room(model), schema = inDefs(input), defs = defsOf(schema); for (const k of DEFS) delete schema[k];
  let root = schema; while (root.$ref && defs[target(root.$ref)]) root = defs[target(root.$ref)];
  if (!isObj(root.properties)) return { parts: [], left: ['The schema is not an object with fields, so there is nothing to divide it by.'] };
  const limit = (size || Infinity) - 2, left = [], whole = s => ({ ...s, ...(Object.keys(defs).length && { $defs: defs }) }), fits = s => weigh(whole(s)) <= limit && spread(whole(s)) <= most;
  const put = (base, path, field) => { // base with one more field at this path; the objects on the way hold only the fields of this part
    const [name, ...rest] = path, from = base.from, s = { ...base.s, properties: { ...base.s.properties } }; let here = from.properties[name];
    if (rest.length) { while (here.$ref) here = defs[target(here.$ref)]; const { properties, required, ...note } = here, open = s.properties[name] || { ...note, properties: {}, required: [] }; s.properties[name] = put({ s: open, from: here }, rest, field).s; } else s.properties[name] = here;
    s.required = Object.keys(from.properties).filter(k => k in s.properties && (from.required || []).includes(k)); s.properties = Object.fromEntries(Object.keys(from.properties).filter(k => k in s.properties).map(k => [k, s.properties[k]])); return { s, from };
  };
  const { properties, required, ...head } = root, empty = () => ({ s: { ...head, properties: {}, required: [] }, from: root }), pieces = [];
  const open = (s, path) => { let x = s; while (x.$ref && defs[target(x.$ref)]) x = defs[target(x.$ref)]; for (const n of Object.keys(x.properties)) { const at = [...path, n], one = put(empty(), at); let y = x.properties[n]; while (y.$ref && defs[target(y.$ref)]) y = defs[target(y.$ref)];
    if (fits(one.s)) pieces.push(at); else if (isObj(y.properties) && Object.keys(y.properties).length > 1) open(y, at); else { pieces.push(at); left.push(`${at.join('.')} alone takes ${weigh(whole(one.s))}. ${y.items ? 'Ask for this list in two requests with fewer fields for each entry, and give each entry a number to match them.' : 'It cannot be divided by its fields.'}`); } } };
  open(root, []);
  const parts = []; for (const at of pieces) { const last = parts.at(-1), next = last && put(last.base, at); if (last && fits(next.s)) { last.base = next; last.fields.push(at.join('.')); } else parts.push({ base: put(empty(), at), fields: [at.join('.')] }); }
  return { parts: parts.map(p => { const s = keep(p.base.s, defs); return { schema: s, fields: p.fields, weight: weigh(s) }; }), left };
}
// The answers of the parts, put together again
export const join = answers => answers.reduce((a, b) => { const mix = (x, y) => { for (const [k, v] of Object.entries(y)) x[k] = isObj(v) && isObj(x[k]) ? mix(x[k], v) : v; return x; }; return mix(a, b); }, {});

// All ways out for the parts of one request, see roomOf(). Nothing here changes what the answer can hold.
export function waysOut(parts, model) {
  const now = roomOf(parts, model); if (!now.refused.length) return { room: now };
  const same = parts.map(p => ({ ...p, ...share(p.schema) })), shared = same.some(p => p.changes.length) ? { parts: same.map(({ name, tool, schema, changes }) => ({ name, tool, schema, changes })), room: roomOf(same, model) } : null, base = shared ? same : parts;
  // One field for all others: a strict tool takes more fields inside an object than side by side
  const wrap = now.tool ? parts.filter(p => p.tool && Object.keys(isObj(p.schema?.properties) ? p.schema.properties : {}).length > now.tool).map(p => p.name) : [];
  // Without "strict" on the largest tools
  const loosen = [], rest = [...base], fits = () => !roomOf(rest, model).refused.length; for (const t of roomOf(base, model).parts.filter(p => p.tool).sort((a, b) => b.weight - a.weight)) { if (fits()) break; loosen.push(t.name); rest.splice(rest.findIndex(p => p.name === t.name), 1); }
  const form = base.find(p => !p.tool), cut = form && split(form.schema, model);
  const order = now.crowded.map(x => `${x.part === 'output schema' ? '' : `${x.part}: `}${x.at === 'the schema' ? 'The schema' : x.at} has ${x.optional} field${x.optional === 1 ? '' : 's'} that may be left out, and each one doubles the fields behind it.${x.fits ? ' With the optional ones at the end it fits.' : ''} Better: require them all and let them be null.`);
  return { room: now, order, largest: parts.flatMap(p => sections(p.schema).map(x => ({ part: p.name, ...x }))).sort((a, b) => b.weight - a.weight), shared, wrap, loosen, split: cut && cut.parts.length > 1 ? cut : null, left: cut?.left || [] };
}
