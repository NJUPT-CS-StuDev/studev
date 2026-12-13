'use strict';
// Functional origin for the existing Debug shells. Never expose it beyond loopback.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {createHash} = require('node:crypto');

const page = '/world/next/';
const manifest = page+'assets/manifest.json';
const types = {'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript',
  '.json':'application/json','.woff2':'font/woff2','.wasm':'application/wasm',
  '.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml',
  '.glb':'model/gltf-binary','.ktx2':'image/ktx2','.webmanifest':'application/manifest+json'};
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function createOrigin(folder, modeFile, locks, holdMs=45_000) {
  const root=fs.realpathSync(folder);
  const boundedFile = relative => {
    const file=fs.realpathSync(path.resolve(root,'.'+relative));
    if (!file.startsWith(root+path.sep)) throw Error('Path escapes origin');
    return file;
  };
  const pageBytes=fs.readFileSync(boundedFile(page+'index.html'));
  const manifestBytes=fs.readFileSync(boundedFile(manifest));
  if (sha(pageBytes)!==locks.page || sha(manifestBytes)!==locks.manifest) throw Error('Preview HTML or manifest mismatch');

  const server=http.createServer((req,res)=>{
    const finish = (status, body=Buffer.alloc(0), type='text/plain') => {
      res.writeHead(status,{'Content-Type':type,'Content-Length':body.length,'Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff'});
      res.end(body);
    };
    const port=server.address().port;
    if (!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host) || req.method!=='GET')
      return finish(400);
    const request=req.url.split('?')[0];
    // Only the preview, its static assets, and built JS/CSS/fonts. No old world, control endpoint or directory listing.
    if (!/^\/[a-zA-Z0-9/_.-]+$/.test(request) || request.split('/').some(s=>s==='.'||s==='..'))
      return finish(404);
    if (request===page) return finish(200,pageBytes,types['.html']);
    if (request===manifest) {
      let mode;
      try { mode=fs.readFileSync(modeFile,'utf8').trim(); }
      catch { return finish(500); }
      if (mode==='ok') return finish(200,manifestBytes,types['.json']);
      if (mode==='fail') return finish(503);
      if (mode==='hold') {
        // Snapshot the requested fault. Switching the file affects the next navigation/Retry only.
        const hold=setTimeout(()=>finish(503),holdMs);
        res.on('close',()=>clearTimeout(hold));
        return;
      }
      return finish(500);
    }
    if (!request.startsWith('/_astro/') && !request.startsWith(page+'assets/') &&
        !request.startsWith('/pwa-icons/') && request!=='/manifest.webmanifest') return finish(404);
    const type=types[path.extname(request)];
    if (!type || type===types['.html']) return finish(404);
    try { return finish(200,fs.readFileSync(boundedFile(request)),type); }
    catch { return finish(404); }
  });
  return server;
}
if(require.main===module) {
  try {
    const [folder,mode,htmlHash,manifestHash,port='38960']=process.argv.slice(2);
    if (!folder || !mode || ![htmlHash,manifestHash].every(h=>/^[0-9a-f]{64}$/.test(h??'')) ||
        !/^\d{1,5}$/.test(port) || +port>65535)
      throw Error('Usage: node recovery-origin.cjs DIST MODE_FILE HTML_SHA256 MANIFEST_SHA256 [PORT]');
    const server=createOrigin(folder,mode,{page:htmlHash,manifest:manifestHash});
    server.listen(+port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port+page));
  } catch(error) {
    console.error(error.message);
    process.exitCode=2;
  }
}
module.exports={createOrigin};
