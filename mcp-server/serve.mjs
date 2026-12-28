// Runs the server on your machine: npm install && npm start, then http://127.0.0.1:8787/mcp
import { createServer } from 'node:http';
import handler from './api/mcp.js';
const port = Number(process.env.PORT || 8787);
createServer(async (req, res) => {
  const parts = []; for await (const c of req) parts.push(c);
  req.body = Buffer.concat(parts).toString('utf8');
  res.status = code => { res.statusCode = code; return res; };
  res.json = x => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(x)); };
  await handler(req, res);
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/mcp`));
