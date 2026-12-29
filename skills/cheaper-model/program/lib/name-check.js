// Code that looks at the model's name to decide what to send, and knows GPT-5 but not GPT-6:
// `model.startsWith("gpt-5")`, /^(o\d|gpt-5)/, ("o1", "o3", "gpt-5"). GPT-6 Luna is then treated like GPT-4o, and the API refuses the request.
export const NAMES = 'https://just-api.ai/gpt-6-reasoning-model-check';
const Q = '["\'`]', FIVE = '(?:[\\w.-]{0,40}/)?gpt-?5-?';
const CALL = new RegExp(`\\.(startsWith|includes|contains)\\(\\s{0,4}(${Q})(${FIVE})\\2\\s{0,4}\\)`), // JavaScript, TypeScript, Java, Kotlin, Swift, Rust
  GO = new RegExp(`strings\\.(HasPrefix|Contains)\\(([^,()]{1,120}(?:\\([^()]{0,80}\\))?),\\s{0,4}"(${FIVE})"\\s*\\)`),
  PHP = new RegExp(`str_(starts_with|contains)\\(([^,()]{1,120}),\\s{0,4}(${Q})(${FIVE})\\3\\s*\\)`),
  PY = new RegExp(`\\.(startswith|StartsWith|start_with\\?|starts_with|StartsWith|hasPrefix)\\(\\s{0,4}(${Q})(${FIVE})\\2\\s{0,4}[),]`), PYIN = new RegExp(`(${Q})(${FIVE})\\1\\s+(?:not\\s+)?in\\s+[\\w.]+`);
const BARE = new RegExp(`(${Q})(${FIVE})\\1`), RE = /(?<=^|[\^|(/:>]|\\b|[)*?+]|["'`])(gpt-?)5(?!\w|\\\.|\.\d|-(?:chat|mini|nano|pro|codex|\d)|-?\w|[^|"'`]{0,3}(?:\([^()]{0,40}(?:\([^()]{0,40}\))?[^()]{0,40}\)\??)?-(?:pro|mini|nano|codex)(?![|)]))/;
const REGEX = /\/\^gpt-?5|\/[^/\s][^\n]*\/[a-z]*\s*\.(?:test|exec)\(|\.(?:match|search|test|matches|MatchString|is_match|fullmatch)\??\(|\bre\.\w+\(|MustCompile|Regex|new RegExp|preg_match|Pattern\.compile|=~|[:=]\s*r?["'`/]\^?\(|return\s+\/|\[\^|\\d|\|o\d|o\d\||\|o\[|\]\|/;
const SERIES = /(?<![\w-])o(?:[134](?!\w)|\\d|\[[\d-]+\])/, USED = /starts_?with|HasPrefix|start_with|prefix|includes|contains|\bany\(|\.some\(|\bin\b|famil|range\s*\[\]string|_TOKENS|_MODELS?\b/i;
const NEXT = /gpt-?(?:[6-9]|\\d|\[[\d-]*[6-9][\d-]*\]|\((?:\?:)?[\d|]*[6-9])|gpt-?\$?\{|gpt_?6/i, SENDS = /max_?(?:completion_?|output_?)?tokens|temperature|top_?p\b|reasoning|effort/i, REMARK = /^\s*(?:#|\/\/|\*|\/\*|--|"""|''')/;
const both = (a, b) => `(${a} || ${b})`;
// The same line with GPT-6 in it, or null where a line alone does not say how.
function mend(l) {
  let m;
  if ((m = l.match(GO))) return l.replace(m[0], both(m[0], m[0].replace(/5(-?")/, '6$1')));
  if ((m = l.match(PHP))) return l.replace(m[0], both(m[0], m[0].replace(/5(-?["'])/, '6$1')));
  if ((m = l.match(/\.startswith\(\s*(["'])((?:[\w.-]*\/)?gpt-?)5(-?)\1\s*\)/))) return l.replace(m[0], `.startswith((${m[1]}${m[2]}5${m[3]}${m[1]}, ${m[1]}${m[2]}6${m[3]}${m[1]}))`);
  if ((m = l.match(CALL))) { // what stands before the point is asked twice
    const of = l.slice(Math.max(0, m.index - 120), m.index).match(/[\w$][\w$.?]*(?:\([\w$.? ]*\)\??)?(?:\.[\w$]+(?:\(\))?)*\??$/)?.[0]; if (!of) return null;
    return l.replace(of + m[0], both(of + m[0], of + m[0].replace(/5(-?["'`]\s*\))$/, '6$1')));
  }
  if (RE.test(l) && REGEX.test(l) && !BARE.test(l)) { // (-|$) after the name lets gpt-6-luna through and stops gpt-6.1-terra
    const rest = l.slice(l.search(RE)).replace(/^gpt-?5/, ''); if (/^[^|]*\(-mini/.test(rest)) return null; // it lists the endings of GPT-5
    const end = !/^\((?:\?:)?\\\./.test(rest) && rest.match(/\((?:\?:)?[^()$]{0,60}\$[^()]{0,60}\)/);
    return l.replace(RE, end && !/[.b]/.test(end[0]) ? '$1[5-9](?:\\.\\d+)?' : '$1[5-9]');
  }
  if (SERIES.test(l) && (m = l.match(BARE)) && /[,([{]\s*$|^\s*$/.test(l.slice(0, m.index)) ) return l.replace(m[0], `${m[0]}, ${m[0].replace('5', '6')}`);
  return null;
}
const SKIP = l => l.length > 600 || REMARK.test(l) || !/gpt-?5/.test(l) || (/(?<!chat)gpt-?4[\w.\\-]*["'`|)]/.test(l) && !CALL.test(l) && !GO.test(l)); // a list of all models, for pictures or a menu
const around = (rows, i, b) => rows.slice(Math.max(0, i - b), i + b + 1).join('\n');
const asks = l => [CALL, GO, PHP, PY, PYIN].some(r => r.test(l)) || (!BARE.test(l) && RE.test(l) && REGEX.test(l));
// The lines that look at a name. "gpt-5" there is no model that anybody asks for.
export function nameTests(text) { const s = String(text ?? ''); let n = 0; return new Set(/gpt-?5/.test(s) ? s.split('\n').flatMap((l, i) => (!SKIP(l) && n++ < 600 && asks(l) ? [i + 1] : [])) : []); }
export function behind(text) { // [{ line, code, fix, minimal }]
  const src = String(text ?? ''), rows = src.split('\n'), out = [];
  if (!/gpt-?5/.test(src)) return out;
  for (let i = 0, looked = 0; i < rows.length && looked < 600; i++) {
    const l = rows[i]; if (SKIP(l)) continue; looked++;
    if (!asks(l) && !(BARE.test(l) && SERIES.test(around(rows, i, 3)) && USED.test(around(rows, i, 4)))) continue;
    if (/(?:return|[:=])\s*\d[\d_]{4,}/.test(l) || NEXT.test(around(rows, i, 10)) || !SENDS.test(around(rows, i, 24))) continue;
    const least = /['"`]minimal['"`]/; if (least.test(l)) continue; // GPT-5 takes the effort `minimal`, and nothing after it does. A line that says so is right.
    out.push({ line: i + 1, code: l.trim(), fix: mend(l.trim()), ...(least.test(around(rows, i, 4)) ? { minimal: true } : {}) });
  }
  return out;
}
// The whole text with GPT-6 in every line where one line says how. { text, fixed, left }
export function mendAll(text) {
  const rows = String(text ?? '').split('\n'), found = behind(text); let fixed = 0;
  for (const b of found) if (b.fix) { const i = b.line - 1; rows[i] = rows[i].match(/^\s*/)[0] + b.fix + (/\r$/.test(rows[i]) ? '\r' : ''); fixed++; }
  return { text: rows.join('\n'), found, fixed, left: found.length - fixed };
}
