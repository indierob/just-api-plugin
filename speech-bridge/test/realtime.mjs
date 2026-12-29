// Stand-in for OpenAI's speech on and after 6 January 2027, following its documentation. No connection to OpenAI.
//   node realtime.mjs <port>     POST /v1/audio/speech → 404 (or audio with BEFORE=1), WebSocket /v1/realtime → speaks a tone per word
import http from 'node:http';
import crypto from 'node:crypto';
export const VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse', 'marin', 'cedar'];
const frame = s => { const d = Buffer.from(s), n = d.length; const h = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x81, 127, 0, 0, 0, 0]), (() => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; })()]); return Buffer.concat([h, d]); };
const tone = (ms, hz) => { const n = 24 * ms, b = Buffer.alloc(n * 2); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(6000 * Math.sin(2 * Math.PI * hz * i / 24000)), i * 2); return b; };
export function realtime({ say = t => t, before = false, seen = [] } = {}) {
  const s = http.createServer(async (q, r) => {
    let raw = ''; for await (const c of q) raw += c; const b = raw ? JSON.parse(raw) : {}; seen.push({ path: q.url, ...b });
    if (/audio\/speech/.test(q.url) && before) return r.writeHead(200, { 'content-type': 'audio/pcm' }).end(tone(300, 440));
    if (/chat\/completions/.test(q.url) && b.model === 'gpt-audio-1.5') { // answers a bare sentence, reads what stands in <read>, as dot-agent-deck measured
      const m = String(b.messages.at(-1).content).match(/<read>([\s\S]*)<\/read>/), t = m ? say(m[1], 1) : 'Sure, happy to help.';
      return r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 0, model: b.model, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: null, audio: { id: 'a', expires_at: 0, transcript: t, data: tone(300, 440).toString('base64') } } }] }));
    }
    r.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: `The model \`${b.model}\` has been deprecated, learn more here: https://platform.openai.com/docs/deprecations`, type: 'invalid_request_error', param: null, code: 'model_not_found' } }));
  });
  s.on('upgrade', (q, sock) => {
    const model = new URL(q.url, 'http://x').searchParams.get('model');
    const bad = !/^Bearer (?!sk-bad).+/.test(q.headers.authorization || '');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${crypto.createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
    const send = o => sock.writable && sock.write(frame(JSON.stringify(o))), err = (message, code) => send({ type: 'error', error: { type: 'invalid_request_error', code, message } });
    let session = {}, items = [], buf = Buffer.alloc(0), n = 0; if (bad) err('Incorrect API key provided.', 'invalid_api_key'); else send({ type: 'session.created', session: { model } }); // a wrong key is no HTTP 401 there
    const on = e => {
      seen.push({ model, ...e }); if (bad) return;
      if (!/^gpt-realtime/.test(model)) return err(`The model \`${model}\` does not exist`, 'model_not_found');
      if (e.type === 'session.update') { session = e.session; return send({ type: 'session.updated', session }); }
      if (e.type === 'conversation.item.create') return void items.push(e.item);
      if (e.type !== 'response.create') return;
      const o = e.response || {}, voice = o.audio?.output?.voice ?? session.audio?.output?.voice ?? 'marin', text = ((o.input || items).at(-1)?.content?.[0]?.text ?? '').split('Script line:\n').at(-1), id = `resp_${++n}`;
      if (typeof voice === 'string' && !VOICES.includes(voice)) return err(`Invalid value: '${voice}'. Supported values are: ${VOICES.map(v => `'${v}'`).join(', ')}.`, 'invalid_value');
      const words = say(text, n); send({ type: 'response.created', response: { id, metadata: o.metadata } });
      for (const [i, w] of words.split(/\s+/).entries()) send({ type: 'response.output_audio.delta', response_id: id, delta: tone(60 + 10 * w.length, 220 + 40 * (i % 8)).toString('base64') });
      send({ type: 'response.output_audio_transcript.done', response_id: id, transcript: words });
      send({ type: 'response.done', response: { id, status: 'completed', metadata: o.metadata, usage: { input_tokens: 60, output_tokens: 20 * words.split(/\s+/).length } } });
    };
    sock.on('error', () => {}); sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 6) {
        let l = buf[1] & 127, at = 2; if (l === 126) { l = buf.readUInt16BE(2); at = 4; } else if (l === 127) { l = Number(buf.readBigUInt64BE(2)); at = 10; }
        if (buf.length < at + 4 + l) return; const mask = buf.subarray(at, at + 4), p = Buffer.from(buf.subarray(at + 4, at + 4 + l)); for (let i = 0; i < l; i++) p[i] ^= mask[i % 4];
        const op = buf[0] & 15; buf = buf.subarray(at + 4 + l); if (op === 8) return sock.end(Buffer.from([0x88, 0])); if (op === 1) on(JSON.parse(p));
      }
    });
  });
  return s;
}
if (process.argv[1]?.endsWith('realtime.mjs')) { const seen = { push: x => console.log(JSON.stringify(x).slice(0, 700)) }; realtime({ before: !!process.env.BEFORE, seen, say: process.env.ANSWER ? () => process.env.ANSWER : t => t }).listen(Number(process.argv[2]) || 8920, '127.0.0.1'); }
