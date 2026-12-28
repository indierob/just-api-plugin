// Claude sometimes closes a field inside its own value and writes the next fields as text behind it:
// { root_cause: 'The rate is missing.</root_cause>\n<parameter name="affected_services">["invoice-api"]' }. This takes them apart again.
// Used by /claude-parameter-name-in-tool-input and by the server for agents.
const NEXT = String.raw`\s*<(?:(?:antml:)?parameter name="([^"]+)"|([A-Za-z_][\w.-]*)"?)>`; // or, rarely, <affected_services> itself
const quoted = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const typesOf = s => isObject(s) ? [s.type, ...['anyOf', 'oneOf'].flatMap(k => Array.isArray(s[k]) ? s[k].flatMap(typesOf) : [])].flat().filter(Boolean) : [];
// The text of a field as a value: a string stays a string, everything else was written as JSON
function valueOf(text, schema) {
  const types = typesOf(schema), t = text.trim();
  if (types.length ? types.every(x => x === 'string') : !/^[[{]/.test(t)) return text;
  try { return JSON.parse(t); } catch { return types.includes('string') || !types.length ? text : undefined; }
}
// { input, moved: [{ from, to, was }], unread: [name] }. `schema` is the input_schema of the tool. The object that comes in stays as it is.
export function unpackCall(input, schema) {
  const out = { ...input }, moved = [], unread = [], props = isObject(schema?.properties) ? schema.properties : null;
  if (!isObject(input)) return { input, moved, unread };
  for (const [key, value] of Object.entries(input)) {
    if (typeof value !== 'string') continue;
    const cut = new RegExp(`</(?:${quoted(key)}|(?:antml:)?parameter)>${NEXT}`).exec(value);
    let name = cut && (cut[1] || cut[2]);
    if (!name || (props && !Object.hasOwn(props, name)) || (cut[2] && value.slice(0, cut.index).includes(`<${key}>`))) continue; // XML that the value is meant to hold
    out[key] = value.slice(0, cut.index);
    let rest = value.slice(cut.index + cut[0].length);
    while (name) {
      const end = new RegExp(`</(?:${quoted(name)}|(?:antml:)?parameter)>(?:${NEXT}|\\s*(?:</(?:antml:)?invoke>[\\s\\S]*)?$)`).exec(rest), text = end ? rest.slice(0, end.index) : rest, got = valueOf(text, props?.[name]);
      if (props && !Object.hasOwn(props, name)) unread.push(name);
      else if (got === undefined) unread.push(name);
      else { moved.push({ from: key, to: name, ...(Object.hasOwn(input, name) && { was: input[name] }) }); out[name] = got; }
      name = end?.[1] || end?.[2]; rest = end ? rest.slice(end.index + end[0].length) : '';
    }
  }
  return { input: out, moved, unread };
}
// The same for everything in a JSON value: an input, a tool_use block, a whole answer, a list of them. `schemas` is the list of your tools, if you have it.
export function unpackAll(x, schemas) {
  const calls = [], walk = (v, name) => {
    if (Array.isArray(v)) return v.map(y => walk(y, name));
    if (!isObject(v)) return v;
    const tool = v.type === 'tool_use' ? v.name : name, r = unpackCall(v, name && Array.isArray(schemas) ? schemas.find(t => t?.name === name)?.input_schema : undefined);
    if (r.moved.length || r.unread.length) calls.push({ ...(name && { tool: name }), moved: r.moved, unread: r.unread });
    return Object.fromEntries(Object.entries(r.input).map(([k, y]) => [k, walk(y, k === 'input' ? tool : undefined)]));
  };
  return { fixed: walk(x), calls };
}
