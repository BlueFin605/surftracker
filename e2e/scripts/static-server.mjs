// Serves a built single-page app: node static-server.mjs <dir> <port>. Unknown paths get index.html. 127.0.0.1 only.
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';

const [dir, port] = process.argv.slice(2);
const root = resolve(dir);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

async function isFile(path) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false; // Missing: the caller falls back to index.html.
  }
}

/** The file path a request asks for, or undefined when its address is malformed. */
function targetOf(url) {
  try {
    return normalize(join(root, decodeURIComponent(new URL(url, 'http://x').pathname)));
  } catch {
    return undefined;
  }
}

createServer(async (req, res) => {
  const target = targetOf(req.url ?? '/');
  if (target === undefined) {
    res.writeHead(400).end();
    return;
  }
  const file = target.startsWith(root + sep) && (await isFile(target)) ? target : join(root, 'index.html');
  try {
    const content = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(content);
  } catch (err) {
    console.error(err);
    res.writeHead(500).end();
  }
}).listen(Number(port), '127.0.0.1', () => console.log(`serving ${root} on ${port}`));
