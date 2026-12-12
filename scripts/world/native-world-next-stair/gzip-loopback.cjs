// Local-only content-coding witness. The upstream is the locked Astro dev
// server, not a production origin. No changes to asset bytes after decoding.
'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const z = require('node:zlib');
const [portText,ready,journal] = process.argv.slice(2);
const upstreamPort = Number(portText);
assert.ok(Number.isInteger(upstreamPort) && upstreamPort > 0 && upstreamPort <= 65535 && ready && journal);
const log = fs.createWriteStream(journal);
let run;
const server = http.createServer((req,res)=>{
  if (req.method !== 'GET' || !req.url.startsWith('/') || req.url.startsWith('//')) {
    res.writeHead(405).end();
    return;
  }
  const url = new URL(req.url,'http://127.0.0.1/');
  if (url.pathname === '/world/next/') run = url.search;
  const label = run;
  const headers = {...req.headers, host:`127.0.0.1:${upstreamPort}`};
  headers['accept-encoding'] = 'identity';
  delete headers['if-none-match'];
  delete headers['if-modified-since'];
  const up = http.request({host:'127.0.0.1',port:upstreamPort,path:req.url,headers},r=>{
    const chunks = [];
    r.on('data',b=>chunks.push(b));
    r.on('end',()=>{
      const plain = Buffer.concat(chunks);
      const status = r.statusCode;
      const h = {...r.headers,'cache-control':'no-store',vary:'Accept-Encoding'};
      delete h['transfer-encoding'];
      delete h['content-length'];
      delete h.etag;
      if (h['content-encoding'] && h['content-encoding'] !== 'identity') {
        res.writeHead(502).end();
        return;
      }
      delete h['content-encoding'];
      const gzip = status === 200 && /(?:^|[, ])gzip(?:[, ;]|$)/.test(req.headers['accept-encoding'] || '');
      const zipped = gzip ? z.gzipSync(plain,{level:6}) : null;
      const encoded = zipped && zipped.length < plain.length;
      const body = encoded ? zipped : plain;
      if (encoded) h['content-encoding'] = 'gzip';
      h['content-length'] = body.length;
      log.write(JSON.stringify({run:label,path:url.pathname+url.search,status,
        encoding:encoded?'gzip':'identity',encoded:body.length,decoded:plain.length})+'\n');
      res.writeHead(status,h).end(body);
    });
    r.on('error',()=>{ if (!res.headersSent) res.writeHead(502); res.end(); });
  });
  up.on('error',()=>{ if (!res.headersSent) res.writeHead(502); res.end(); });
  up.end();
});
server.listen(0,'127.0.0.1',()=>fs.writeFileSync(ready,String(server.address().port)));
