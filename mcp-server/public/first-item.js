// Code that takes the text of an OpenAI answer (Responses API) from output[0].content[0]. GPT-4o and GPT-4.1 put the text there.
// A model that reasons puts a reasoning item first: then this place is empty, or the code stops. OpenAI's guide on text generation warns of it.
// Used by the checks on our pages and by `just-api models`. It reads text and runs nothing.
export const FIRST_PAGE = 'https://just-api.ai/openai-empty-response';
const READS = [
  [/(?:(?:\?\.|->|\.)|(?<![\w$.]))output\s*(?:\?\.|!)?\[\s*0\s*\]\s*!?(?:\?\.|->|\.)\s*content\s*(?:\?\.|!)?\[\s*0\s*\]/, null], // response.output[0].content[0].text, also with ?. or ->
  [/\[\s*(['"])output\1\s*\]\s*(?:\?\.)?\[\s*0\s*\]\s*(?:\?\.)?\[\s*(['"])content\2\s*\]\s*(?:\?\.)?\[\s*0\s*\]/, null], // data['output'][0]['content'][0]['text']
  [/\.get\(\s*(['"])output\1[^)\n]{0,12}\)\s*\[\s*0\s*\]/, 'py'], // data.get("output", [{}])[0]
  [/\.Output\[0\]\.Content\[0\]/, 'go'],
  [/\.GetProperty\(\s*"output"\s*\)\s*\[\s*0\s*\]/, null], // root.GetProperty("output")[0], .NET
];
const NOTE = /^\s*(?:\/\/|#|\*|\/\*|<!--)/;
// Code that picks the message out of the list is right, wherever it stands in the file
const PICKS = /\btype['"]?\s*\]?\s*\)?\s*(?:={2,3}|!={1,2}|=>|\bin\b)\s*[[(]?\s*['"`](?:message|output_text)['"`]|['"`](?:message|output_text)['"`]\s*(?:={2,3}|!={1,2})|ResponseOutputMessage|case\s+['"`](?:message|output_text)['"`]|GetString\(\)\s*(?:==|is)\s*"(?:message|output_text)"|ValueEquals\(\s*"(?:message|output_text)"/;
// A workflow of n8n. Its own OpenAI step hands on only the messages, so there the text is the first item, unless "Simplify Output" is off.
// Right as well: `output` of another step. Wrong: an HTTP Request step to /v1/responses.
function n8nReads(src) {
  if (!/n8n-nodes/.test(src) || !/"nodes"\s*:/.test(src)) return true;
  if (/\/v1\/responses/.test(src)) return true;
  return /"simplify"\s*:\s*false/.test(src) && /langchain\.openAi"/.test(src);
}
export const langOf = (src, name = '') => /\.py$|\.ipynb$/i.test(name) ? 'py' : /\.(?:php|inc)$/i.test(name) ? 'php' : /\.go$/i.test(name) ? 'go' : /\.cs$/i.test(name) ? 'cs' : /\.[cm]?[jt]sx?$|\.vue$/i.test(name) ? 'js'
  : /n8n-nodes|\$json\.output/.test(src) ? 'n8n' : /<\?php|\$\w+\s*(?:=|\[|->)/.test(src) ? 'php' : /\bGetProperty\(\s*"|\bJsonElement\b|^\s*using [\w.]+;/m.test(src) ? 'cs' : /^\s*package \w+|:=/m.test(src) ? 'go' : /^\s*(?:def |from [\w.]+ import|import \w+\s*$|print\(|elif )/m.test(src) || /\bNone\b/.test(src) ? 'py' : 'js';
// [{ line, text, lang, by: 'http' | 'library' | '' }]
export function firstItem(text, name = '') {
  const src = String(text ?? ''); if (!/output/i.test(src) || PICKS.test(src) || !n8nReads(src)) return [];
  const raw = /\/v1\/responses|["'`/]responses["'`]/.test(src), lib = !raw && /\bresponses\s*\.\s*(?:create|parse|stream|retrieve|with_raw_response)\b|\.Responses\.New\b/.test(src), lang = langOf(src, name);
  return src.split('\n').flatMap((l, i, all) => {
    if (l.length > 2000 || NOTE.test(l) || /transcript/.test(l) || !READS.some(([re, only]) => re.test(l) && (!only || only === lang))) return [];
    // The libraries of OpenAI also give output_text, the whole text. The answer over HTTP has no such field.
    if (!raw && /\boutput_text\b/.test(all.slice(Math.max(0, i - 12), i + 2).join('\n'))) return [];
    return [{ line: i + 1, text: l.trim().slice(0, 200), lang, by: raw || lang === 'cs' || lang === 'n8n' ? 'http' : lib ? 'library' : '' }];
  });
}
export const TEXT_FIX = {
  js: `const text = data.output
  .filter(item => item.type === 'message')
  .flatMap(item => item.content)
  .filter(part => part.type === 'output_text')
  .map(part => part.text)
  .join('');`,
  py: `text = "".join(
    part["text"]
    for item in data["output"] if item["type"] == "message"
    for part in item["content"] if part["type"] == "output_text"
)`,
  php: `$text = '';
foreach ( $data['output'] ?? array() as $item ) {
	if ( 'message' !== ( $item['type'] ?? '' ) ) {
		continue;
	}
	foreach ( $item['content'] ?? array() as $part ) {
		if ( 'output_text' === ( $part['type'] ?? '' ) ) {
			$text .= $part['text'];
		}
	}
}`,
  cs: `string text = string.Concat(root.GetProperty("output").EnumerateArray()
    .Where(item => item.GetProperty("type").GetString() == "message")
    .SelectMany(item => item.GetProperty("content").EnumerateArray())
    .Where(part => part.GetProperty("type").GetString() == "output_text")
    .Select(part => part.GetProperty("text").GetString()));`,
  n8n: "{{ $json.output.find(o => o.type === 'message').content.find(p => p.type === 'output_text').text }}",
};
// The libraries of OpenAI put the text together themselves
export const TEXT_LIB = { js: 'const text = response.output_text;', py: 'text = response.output_text', go: 'text := resp.OutputText()' };
