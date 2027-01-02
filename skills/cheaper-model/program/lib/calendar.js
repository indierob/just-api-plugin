// Writes a calendar file (.ics, RFC 5545) with whole days. Used by the shutdown calendar of the site and by `just-api clients`.
const text = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/([;,])/g, '\\$1').replace(/\r?\n/g, '\\n');
const fold = line => { // at most 75 bytes in a line, and no character cut in two
  const out = []; let now = '', size = 0;
  for (const c of line) { const n = new TextEncoder().encode(c).length; if (size + n > (out.length ? 74 : 75)) { out.push(now); now = ''; size = 0; } now += c; size += n; }
  return [...out, now].join('\r\n ');
};
const plain = iso => iso.replace(/-/g, ''), next = iso => new Date(Date.parse(iso + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
/** events: [{ id, day: '2027-01-14', title, more, url, before: days of warning }]. `made` is an ISO date or time. */
export function ics(events, { name, about = '', made = new Date().toISOString() }) {
  const stamp = (made.length === 10 ? made + 'T00:00:00.000Z' : made).replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Just API//AI models that end//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${text(name)}`, ...(about ? [`X-WR-CALDESC:${text(about)}`] : []), 'REFRESH-INTERVAL;VALUE=DURATION:P1D', 'X-PUBLISHED-TTL:P1D',
    ...events.flatMap(e => ['BEGIN:VEVENT', `UID:${e.id}@just-api.ai`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${plain(e.day)}`, `DTEND;VALUE=DATE:${plain(next(e.day))}`, `SUMMARY:${text(e.title)}`, ...(e.more ? [`DESCRIPTION:${text(e.more)}`] : []), ...(e.url ? [`URL:${e.url}`] : []), 'TRANSP:TRANSPARENT',
      ...(e.before ? ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(e.title)}`, `TRIGGER:-P${e.before}D`, 'END:VALARM'] : []), 'END:VEVENT']), 'END:VCALENDAR'];
  return lines.map(fold).join('\r\n') + '\r\n';
}
const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** One event for every client and day, from the list that clients() gives. Only days that are still to come. */
export function clientDays(all) {
  const used = new Map(), out = [];
  for (const c of all) { const days = new Map(); let id = slug(c.name) || 'client'; const n = (used.get(id) ?? 0) + 1; used.set(id, n); if (n > 1) id += `-${n}`;
    for (const r of c.rows) if (r.state === 'soon' && r.date) days.set(r.date, (days.get(r.date) ?? 0) + 1);
    for (const [day, k] of days) out.push({ id: `client-${id}-${day}`, day, title: `${c.name}: ${k} ${k === 1 ? 'place' : 'places'} with an AI model that ends today`, more: 'From this day on the model answers with an error, or the platform puts another one in its place. Which place and what to do: see the report of just-api clients.', url: 'https://just-api.ai/ai-agency-client-check', before: 7 }); }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.title.localeCompare(b.title));
}
