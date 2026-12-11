// Local production dist. Match the HTTP-header rules from the checked-in EdgeOne file;
// never inject COOP/COEP, substitute missing assets, or fall back to index.html.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat, realpath } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';

const mime = { '.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript',
  '.json':'application/json','.wasm':'application/wasm','.css':'text/css','.txt':'text/plain',
  '.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.ico':'image/x-icon' };
function matcher(pattern) {
  return new RegExp('^' + pattern.split('*').map(s => [...s].map(c => /[\w/:-]/u.test(c) ? c : '\\' + c).join('')).join('.*') + '$');
}
export async function serveWorld(dist, edgePath) {
  const dir = await realpath(dist), rules = JSON.parse(await readFile(edgePath, 'utf8')).headers
    .map(rule => [matcher(rule.source),rule.headers]);
  const transfers = [], files = [];
  async function inventory(dirPath, prefix) {
    for (const f of await readdir(dirPath, { withFileTypes:true })) {
      const name = prefix + '/' + f.name, path = join(dirPath, f.name);
      if(f.isDirectory()) await inventory(path, name);
      else if(f.isFile()) files.push({ path:name, bytes:(await stat(path)).size });
      else throw Error('unexpected non-regular world asset: ' + name);
    }
  }
  await inventory(join(dir, 'world'), '/world');
  const server = createServer(async (req,res) => {
    const uri = new URL(req.url, 'http://127.0.0.1'), reqPath = uri.pathname;
    const row = { path:reqPath, status:0, bytes:0, startedAt:Date.now() }; transfers.push(row);
    const done = () => {row.finishedAt ??= Date.now(); row.status = res.statusCode;};
    res.on('finish', done); res.on('close', done);
    try {
      for (const [matches,headers] of rules) if(matches.test(reqPath)) for(const h of headers) res.setHeader(h.key,h.value);
      if(!['GET','HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
      const path=await realpath(resolve(dir,'.'+decodeURIComponent(reqPath)+(reqPath.endsWith('/')?'index.html':'')));
      if(!path.startsWith(dir + sep)) { res.writeHead(403).end(); return; }
      const info = await stat(path); if(!info.isFile()) { res.writeHead(404).end(); return; }
      let from = 0, to = info.size - 1, status=200;
      if(req.headers.range) {
        const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
        if(!m || (!m[1]&&!m[2])) {res.writeHead(416).end(); return;}
        from=m[1]?Number(m[1]):Math.max(0,info.size-Number(m[2]));
        to=m[1]&&m[2]?Math.min(to, Number(m[2])):to;
        if(from>to || !Number.isSafeInteger(from) || !Number.isSafeInteger(to)) {res.writeHead(416).end(); return;}
        res.setHeader('Content-Range',`bytes ${from}-${to}/${info.size}`); status=206;
      }
      res.setHeader('Content-Type',mime[extname(path)]||'application/octet-stream');
      res.setHeader('Accept-Ranges','bytes'); res.setHeader('Content-Length',to-from+1); res.writeHead(status);
      if(req.method==='HEAD'||info.size===0) { res.end(); return; }
      const stream = createReadStream(path,{start:from,end:to});
      stream.on('data', data=> {row.bytes+=data.length;}); res.on('close',()=>stream.destroy());
      stream.on('error',e=>res.destroy(e)); stream.pipe(res);
    } catch(e) { if(!res.headersSent) res.writeHead(e.code==='ENOENT' || e.code==='ENOTDIR'?404:400); res.end(); }
  });
  await new Promise((ok,fail)=>{server.once('error', fail);server.listen(0,'127.0.0.1',ok);});
  return { origin:'http://127.0.0.1:'+server.address().port, files,transfers,
    close: () => new Promise(ok=> { server.close(ok); server.closeAllConnections(); }) };
}
