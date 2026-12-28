// Reads an n8n workflow and finds the places where its agent can book over an appointment. Returns a repaired copy.
// Every fault and every repair here was run in n8n 1.123.112, 2.50.20 and 3.8.0: https://just-api.ai/ai-agent-double-booking
const CAL = 'n8n-nodes-base.googleCalendarTool', AI = /\$fromAI\s*\(/i, READS = ['getAll', 'availability', 'get'];
const ask = (k, text) => `={{ DateTime.fromISO($fromAI('${k}', '${text}', 'string')).toISO() }}`;
const op = n => (n.parameters?.resource === 'calendar' ? 'availability' : n.parameters?.operation || 'create');
const usual = (v, more) => v === undefined || v === '' || (/^=\{\{\s*\$now/.test(v) && !AI.test(v) && more.test(v));
const id = c => String(c && typeof c === 'object' ? c.value ?? '' : c ?? '');
export const TAKEN = 'Returns the times that are already TAKEN between Start_Time and End_Time. An empty list means that all of this time is free.';
export const FREE = 'Tells you whether the calendar is free between Start_Time and End_Time. Always call this before you create an event. If "available" is false, the time is taken: do not book it.';

export function calendarFix(input) {
  const doc = JSON.parse(JSON.stringify(typeof input === 'string' ? JSON.parse(input) : input)), nodes = Array.isArray(doc?.nodes) ? doc.nodes : [], links = doc.connections || (doc.connections = {}), found = [];
  const say = (n, id, title, text, fixed = true) => found.push({ node: n?.name || '', id, title, text, fixed });
  const to = n => (links[n.name]?.ai_tool || []).flat().filter(Boolean).map(c => c.node);
  const tools = nodes.filter(n => n?.type === CAL && !n.disabled), agents = [...new Set(tools.flatMap(to))];
  for (const n of tools) {
    const p = n.parameters || (n.parameters = {}), v = Number(n.typeVersion) || 1, old = v < 1.3, kind = op(n), manual = text => Object.assign(p, { descriptionType: 'manual', toolDescription: text });
    if (kind === 'getAll') {
      const o = p.options || (p.options = {}), at = old ? o : p, fill = () => { at.timeMin = ask('After', 'Start of the day that the customer asks about, for example 2027-01-07T00:00:00'); at.timeMax = ask('Before', 'End of that day, for example 2027-01-07T23:59:00'); p.returnAll = true; delete p.limit; };
      const late = usual(at.timeMax ?? o.timeMax, /week/), early = at.timeMin ?? o.timeMin;
      if (!old && late && !o.timeMax) { fill(); say(n, 'week', 'It sees only the next seven days', 'The field “Before” still has its first value, one week from now, and the model cannot change it. For any later day the calendar looks empty. Now the model fills in the day.'); }
      else if (old && late && !early) { fill(); say(n, 'dates', 'It asks for 50 events without a date', 'No dates are set, so Google may send 50 old events and leave out the day that matters. Now the model fills in the day.'); }
      else if (p.returnAll !== true && (AI.test(String(p.limit ?? '')) || (p.limit !== undefined && !(Number(p.limit) >= 50)))) { const free = AI.test(String(p.limit)); say(n, 'limit', free ? 'The model decides how many events it reads' : `It reads only ${p.limit} events`, (free ? 'If it asks for too few, other appointments are missing' : 'On a busy day the other appointments are missing') + ', and the model takes that time for free. Now it reads all events of the time it asks about.'); p.returnAll = true; delete p.limit; }
      if (old && !o.singleEvents) { o.singleEvents = true; say(n, 'series', 'It does not see the dates of repeated appointments', 'This version of the node asks Google for a repeated appointment once, with the date of the first one. A meeting every Tuesday is missing on all later Tuesdays. Now each one is listed.'); }
    }
    if (kind === 'availability') {
      const o = p.options || (p.options = {}), a = 'Start of the time to check, for example 2027-01-07T10:00:00', b = 'End of the time to check, for example 2027-01-07T10:30:00', plain = x => AI.test(String(x)) && !/DateTime|setZone|toISO|zone/.test(String(x));
      if (usual(p.timeMin, /./) || usual(p.timeMax, /./)) { p.timeMin = ask('Start_Time', a); p.timeMax = ask('End_Time', b); say(n, 'hour', 'It checks only the coming hour', 'The start and end of the check still have their first values, now and one hour from now. The answer says nothing about the time that the customer wants. Now the model fills in the time.'); }
      else if (plain(p.timeMin) || plain(p.timeMax)) { p.timeMin = ask('Start_Time', a); p.timeMax = ask('End_Time', b); say(n, 'clock', 'It can check another hour than it books', 'This check reads a time without a time zone by the clock of the server, the booking reads it by the time zone of the workflow. Now both use the time zone of the workflow.'); }
      if (o.outputFormat === 'bookedSlots' && !/taken|busy|booked|occupied|not free/i.test(p.toolDescription || '')) { manual(TAKEN); say(n, 'slots', 'The model takes the booked times for free ones', 'The tool is called “Get availability” and answers with a list of times. Nothing says that these times are taken. Now the description says it.'); }
    }
    if (kind === 'create' && (usual(p.start, /./) || usual(p.end, /./))) { p.start = ask('Start', 'Start of the appointment, for example 2027-01-07T10:00:00'); p.end = ask('End', 'End of the appointment, for example 2027-01-07T10:30:00'); say(n, 'now', 'It books this moment, not the time that was agreed', 'The start and end still have their first values, now and one hour from now. Now the model fills them in.'); }
  }
  for (const name of agents) {
    const mine = tools.filter(n => to(n).includes(name)), make = mine.filter(n => op(n) === 'create'), read = mine.filter(n => READS.includes(op(n))), agent = nodes.find(n => n.name === name);
    if (!make.length) continue;
    const other = nodes.some(n => n && !n.disabled && n.type !== CAL && /toolWorkflow|toolHttp|httpRequestTool|toolCode|mcpClient|agentTool|calTool/i.test(n.type || '') && to(n).includes(name));
    if (!read.length && other) say(agent, 'read', 'No calendar tool of this agent reads the calendar', 'It can create events and has no Google Calendar tool to look first. If one of its other tools does that, all is well. If not, add one.', false);
    else if (!read.length) {
      const c = make[0]; let title = 'Check calendar'; for (let i = 2; nodes.some(n => n.name === title); i++) title = 'Check calendar ' + i;
      nodes.push({ id: 'just-api-check-' + (nodes.length + 1), name: title, type: CAL, typeVersion: 1.3, position: [(c.position?.[0] ?? 0) + 160, (c.position?.[1] ?? 0) + 60], parameters: { descriptionType: 'manual', toolDescription: FREE, resource: 'calendar', calendar: c.parameters.calendar, timeMin: ask('Start_Time', 'Start of the time to check, for example 2027-01-07T10:00:00'), timeMax: ask('End_Time', 'End of the time to check, for example 2027-01-07T10:30:00'), options: {} }, ...(c.credentials && { credentials: c.credentials }) });
      links[title] = { ai_tool: [[{ node: name, type: 'ai_tool', index: 0 }]] };
      say(agent, 'read', 'It books without looking at the calendar', `This agent can create events and has no tool that reads the calendar. The copy has a new one, “${title}”, on the same calendar.`);
    }
    const from = new Set(read.map(n => id(n.parameters.calendar))), into = make.map(n => id(n.parameters.calendar)).filter(c => !AI.test(c));
    if (read.length && into.some(c => !from.has(c)) && ![...from].some(c => AI.test(c))) say(agent, 'other', 'It looks at one calendar and books in another', 'Choose the same calendar in all tools of this agent, unless you mean it.', false);
    const words = JSON.stringify([agent?.parameters?.text, agent?.parameters?.options, agent?.parameters?.messages, nodes.filter(n => /\.set$/.test(n?.type)).map(n => n.parameters)] ) || '';
    if (!/\$now|\$today|new Date|DateTime/.test(words) && !nodes.some(n => /dateTimeTool/.test(n?.type || '') && to(n).includes(name))) say(agent, 'today', 'I found no current date in its instructions', 'A model does not know what day it is. Add this line to the system message, as an expression: Now it is {{ $now }}.', false);
  }
  if (!agents.length && tools.some(n => op(n) === 'create') && !tools.some(n => READS.includes(op(n)))) say(null, 'read', 'Nothing here reads the calendar', 'There is a tool that creates events and none that looks at the calendar first. Add the “Availability” tool on the same calendar to the same agent.', false);
  if (agents.length && tools.some(n => op(n) === 'create') && !doc.settings?.timezone) say(null, 'zone', doc.settings ? 'The workflow has no time zone of its own' : 'Look at the time zone of the workflow', (doc.settings ? '' : 'What you copy in the editor does not contain it. ') + 'Without a time zone, n8n uses its own, which is New York if nobody changed it. Open Settings of the workflow and choose the time zone of the calendar.', false);
  return { doc, calendar: tools.length, books: tools.some(n => op(n) === 'create'), found, fixed: found.filter(f => f.fixed), hand: found.filter(f => !f.fixed) };
}
