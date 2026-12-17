// 本地模拟 Toy 子路径托管的静态服务器：http://127.0.0.1:4188/toy/ark9-prism/... -> web/dist/...
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve('D:/sgames/blender-work/scifi_tank_ARK9/web/dist');
const PREFIX = '/toy/ark9-prism/';
const PORT = Number(process.env.PORT || 4188);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const p = decodeURIComponent(u.pathname);
  if (!p.startsWith(PREFIX)) {
    console.log('OUTSIDE_PREFIX', p);
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not under ' + PREFIX);
    return;
  }
  let rel = p.slice(PREFIX.length) || 'index.html';
  const fp = path.resolve(ROOT, rel);
  if (!fp.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  fs.readFile(fp, (err, data) => {
    if (err) { console.log('404', p); res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('404 ' + p); return; }
    if (u.searchParams.get('v') || rel.endsWith('.glb')) console.log('200', p, 'len=' + data.length);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(PORT, '127.0.0.1', () => console.log('TOY_SUBPATH_SERVER_READY http://127.0.0.1:' + PORT + PREFIX));