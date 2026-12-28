// One count per use, in the site's visit statistics: which service, and for the MCP server the tool, whether it worked and the calling program's own name. No address, no content.
export const programName = ua => /^[\w.-]{1,40}/.exec(String(ua ?? ''))?.[0] ?? 'unknown';

export async function count(name, data, program) {
  if (process.env.VERCEL_ENV !== 'production' || program === 'just-api-test') return;
  await fetch('https://just-api.ai/_vercel/insights/event', {
    method: 'POST', signal: AbortSignal.timeout(1500), headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) just-api', 'x-va-server': '1' },
    body: JSON.stringify({ o: 'https://just-api.ai/' + (name === 'mcp_tool' ? 'mcp' : 'runner'), ts: Date.now(), sdkn: '@vercel/analytics/server', sdkv: '2.0.1', r: '', en: name, ed: data }),
  }).catch(() => {});
}
