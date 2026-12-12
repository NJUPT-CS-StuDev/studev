'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const z = require('node:zlib');
const [root, ready, journal] = process.argv.slice(2);
const types = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
  '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
  '.json': 'application/json', '.glb':'model/gltf-binary', '.ktx2':'image/ktx2', '.webmanifest':'application/manifest+json'
};
const routes = new Map();
for (const file of fs.readdirSync(root,{recursive:true})) {
  const rel = file.split(path.sep).join('/');
  const ext = path.extname(rel);
  if (!(ext in types) || !fs.statSync(path.join(root, file)).isFile()) continue;
  if (ext === '.html' && rel !== 'world/next/index.html') continue;
  const body = fs.readFileSync(path.join(root,file));
  const packed = z.gzipSync(body, {level:6});
  routes.set('/'+rel.replace(/index\.html$/, ''), {
    type:types[ext], body, gzip:packed.length < body.length ? packed : null
  });
}
if (!routes.has('/world/next/') || !routes.has('/world/next/assets/manifest.json')) throw Error('Expected staged preview');
const entries = fs.createWriteStream(journal);
let run = null;
const server = http.createServer((req,res)=>{
  const p = new URL(req.url,'http://127.0.0.1/');
  if (p.pathname === '/world/next/') run = p.searchParams.get('camera')+'-'+p.searchParams.get('backend');
  const hit = req.method === 'GET' && routes.get(decodeURIComponent(p.pathname));
  if (!hit) {
    entries.write(JSON.stringify({run, path:p.pathname, code:404, encoded:0, decoded:0})+'\n');
    res.writeHead(404, {'Content-Length':0});res.end();return;
  }
  const gzip = hit.gzip && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  const body = gzip ? hit.gzip : hit.body;
  const h = {'Content-Type':hit.type, 'Content-Length':body.length,'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff', Vary:'Accept-Encoding'};
  if (gzip) h['Content-Encoding']='gzip';
  res.writeHead(200,h);
  entries.write(JSON.stringify({run,path:p.pathname,code:200,encoded:body.length,decoded:hit.body.length,
    encoding:gzip?'gzip':'identity'})+'\n');
  res.end(body);
});
server.listen(0,'127.0.0.1',()=>fs.writeFileSync(ready,String(server.address().port)));
