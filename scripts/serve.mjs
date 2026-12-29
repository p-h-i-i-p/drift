// A tiny static server, because browsers do not load ES modules from file:// pages.
// Usage: node scripts/serve.mjs [folder] [port]
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? '.'), port = Number(process.argv[3] ?? process.env.PORT ?? 5173);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.gif': 'image/gif' };

http.createServer(async (request, response) => {
  try {
    const wanted = decodeURIComponent(new URL(request.url, 'http://localhost').pathname).replace(/\/$/, '/index.html');
    const file = path.join(root, wanted);
    if (file !== root && !file.startsWith(root + path.sep)) throw new Error('outside the folder');
    const body = await fs.readFile(file);
    const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
    response.writeHead(200, { 'content-type': /^(text|application\/json)/.test(type) ? `${type}; charset=utf-8` : type, 'cache-control': 'no-store' });
    response.end(body);
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not found');
  }
}).listen(port, () => console.log(`Drift is running at http://localhost:${port}`));
