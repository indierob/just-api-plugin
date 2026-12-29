// Reads an answer that should be JSON and is not: says why, and gives real JSON when the meaning is certain.
// cause: ok | empty | fence | around | python | apostrophe | newline | comma | cut | unknown
class Cut extends Error {}
function loose(src) {
  let i = 0, depth = 0; const seen = new Set();
  const ws = () => { while (/\s/.test(src[i] || '')) i++; };
  const next = k => { while (/\s/.test(src[k] || '')) k++; return k; };
  // Is the quote at position k the end of the text? Only when what follows can follow a text.
  const ends = (k, place) => {
    const a = next(k + 1), c = src[a];
    if (c === undefined) return true;
    if (place === 'key') return c === ':';
    if (c === ']' || c === '}') { let b = a, n = 0; while (src[b] === ']' || src[b] === '}') { n++; b = next(b + 1); } return n >= depth || src[b] === undefined || src[b] === ','; }
    if (c !== ',') return false;
    const b = next(a + 1), d = src[b];
    if (d === undefined) return true;
    if (place === 'array') return /["'\d\-[{\]tfnTFN]/.test(d);
    if (d === '}') return true;
    return d === '"' || d === "'" ? /^(["'])[^"':\n]{0,80}\1\s*:/.test(src.slice(b)) : false;
  };
  const text = place => {
    const q = src[i++]; let out = '';
    if (q === "'") seen.add('python');
    for (;;) {
      const c = src[i];
      if (c === undefined) throw new Cut();
      if (c === '\\') {
        const e = src[i + 1], esc = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' };
        if (e === undefined) throw new Cut();
        if (e === 'u' && /^[\da-f]{4}$/i.test(src.slice(i + 2, i + 6))) { out += String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16)); i += 6; continue; }
        if (!`"\\/bfnrtu`.includes(e)) seen.add('python');
        out += esc[e] ?? e; i += 2; continue;
      }
      if (c === q) { if (ends(i, place)) { i++; return out; } seen.add('apostrophe'); }
      if (c === '\n') seen.add('newline');
      out += c; i++;
    }
  };
  const value = place => {
    ws(); const c = src[i];
    if (c === undefined) throw new Cut();
    if (c === '"' || c === "'") return text(place);
    if (c === '[' || c === '{') {
      const obj = c === '{', out = obj ? {} : [], close = obj ? '}' : ']'; i++; depth++;
      for (;;) {
        ws(); if (src[i] === undefined) throw new Cut();
        if (src[i] === close) { i++; depth--; return out; }
        if (obj) {
          if (src[i] !== '"' && src[i] !== "'") throw Error('key'); const k = text('key'); ws();
          if (src[i] === undefined) throw new Cut();
          if (src[i++] !== ':') throw Error('colon'); Object.defineProperty(out, k, { value: value('object'), enumerable: true, configurable: true, writable: true });
        } else out.push(value('array'));
        ws(); if (src[i] === undefined) throw new Cut();
        if (src[i] === ',') { i++; ws(); if (src[i] === close) seen.add('comma'); } else if (src[i] !== close) throw Error('separator');
      }
    }
    const w = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|True|False|None)/.exec(src.slice(i));
    if (!w) { if (/^[a-zA-Z\d-]*$/.test(src.slice(i))) throw new Cut(); throw Error('value'); }
    i += w[0].length; if (/^[TFN]/.test(w[0])) seen.add('python');
    return { true: true, True: true, false: false, False: false, null: null, None: null }[w[0]] ?? (w[0] === 'null' || w[0] === 'None' ? null : Number(w[0]));
  };
  return { value: value('top'), seen, end: i };
}
const strict = s => { try { return { value: JSON.parse(s) }; } catch { return null; } };
export function readAnswer(input) {
  const s = String(input ?? '').replace(/^\uFEFF/, '').trim(), causes = [];
  if (!s) return { causes: ['empty'] };
  let r = strict(s); if (r) return { causes: ['ok'], ...r };
  let t = s; const f = /```[\w-]*[ \t]*\n?([\s\S]*?)(?:```|$)/.exec(s);
  if (f && /[[{]/.test(f[1])) { causes.push('fence'); t = f[1].trim(); r = strict(t); if (r) return { causes, ...r }; }
  const a = t.search(/[[{]/); if (a < 0) return { causes: causes.concat('unknown') };
  try {
    // A bracket in the words before the JSON is no JSON: try the next one.
    let from = a, got = null, cut = false;
    for (let n = 0; n < 20 && from >= 0; n++) {
      try { got = loose(t.slice(from)); break; } catch (e) { if (e instanceof Cut) { cut = true; break; } const m = t.slice(from + 1).search(/[[{]/); from = m < 0 ? -1 : from + 1 + m; }
    }
    if (cut) return { causes: causes.concat('cut') };
    if (!got) return { causes: causes.concat('unknown') };
    if (t.slice(0, from).trim() || t.slice(from + got.end).trim()) causes.push('around');
    for (const c of ['python', 'apostrophe', 'newline', 'comma']) if (got.seen.has(c)) causes.push(c);
    return { causes: causes.length ? causes : ['unknown'], value: got.value };
  } catch { return { causes: causes.concat('unknown') }; }
}
// The same fault one step earlier: a prompt that shows the wanted JSON the way Python prints a dict.
export function promptExample(input) {
  const s = String(input ?? ''), out = [];
  for (const m of s.matchAll(/[[{]\s*(?:[[{]\s*)*'[^'\n]{1,80}'\s*:/g)) {
    if (out.length && m.index < out.at(-1).to) continue;
    try { const g = loose(s.slice(m.index)); if (g.seen.has('python')) out.push({ from: m.index, to: m.index + g.end, line: s.slice(0, m.index).split('\n').length, json: JSON.stringify(g.value) }); } catch {}
  }
  let fixed = s; for (const x of [...out].reverse()) fixed = fixed.slice(0, x.from) + x.json + fixed.slice(x.to);
  return { places: out, fixed };
}
