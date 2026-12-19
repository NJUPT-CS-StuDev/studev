import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import product from '../../../product.json' with {type:'json'};
import { distributionNames, verifyDownloads, checkManifest, checkRelease, checkedFeed, admitStore, notDowngrade, checkLive } from '../../../scripts/release/cloud-distribution.mjs';
const hash = b=>createHash('sha256').update(b).digest('hex'), sha='1'.repeat(40);
async function bundle(t) {
    const root=await mkdtemp(join(tmpdir(),'signed-studev-')); t.after(()=>rm(root,{recursive:true,force:true}));
    const dir=join(root,'candidate'), ci=join(root,'ci');await mkdir(dir);await mkdir(ci);
    const n=distributionNames(product), files=new Map(n.all.map(x=>[x,Buffer.from(x)]));
    const full=files.get(n.full);
    const feed={Assets:[{PackageId:product.windows.packageId, Version:product.version, Type:'Full', FileName:n.full, SHA256:hash(full), Size:full.length}]};
    files.set(n.feed,Buffer.from(JSON.stringify(feed)));
    const sum=Buffer.from([...files].map(([name,bytes])=>hash(bytes)+'  '+name).join('\r\n')+'\r\n'), digest=hash(sum);
    files.set('SHA256SUMS',sum);
    for(const [name,b] of files)await writeFile(join(dir,name),b);
    for(const name of n.cli)await writeFile(join(ci,name),files.get(name));
    const meta={isDraft:true,isPrerelease:false,tagName:'v'+product.version,targetCommitish:sha,assets:[...files].map(([name,b])=>({name,digest:'sha256:'+hash(b),state:'uploaded'}))};
    return {n,files,sum,digest,meta,dir,ci,feed};
}
test('admits all nine signed files and the hash-pinned manifest, including independent CI copies',async t=>{
    const x=await bundle(t);const out=await verifyDownloads(product,x.dir,x.ci,x.meta,sha,x.digest);assert.equal(out.hashes.size,9);
    await writeFile(join(x.ci,x.n.cli[0]),'other');await assert.rejects(verifyDownloads(product,x.dir,x.ci,x.meta,sha,x.digest),/exact successful/);
});
test('rejects manifest substitution, duplicate and path-like names, a different tag/SHA, or extra draft assets',async t=>{
    const x=await bundle(t);assert.throws(()=>checkManifest(product,x.sum,'a'.repeat(64)),/sealed cloud receipt/);
    for(const text of [x.sum.toString()+x.sum.toString().split('\r\n')[0]+'\n',x.sum.toString().replace(x.n.apk,'../file')]){
        const b=Buffer.from(text);assert.throws(()=>checkManifest(product,b,hash(b)),/unexpected/);
    }
    const h=checkManifest(product,x.sum,x.digest);
    assert.throws(()=>checkRelease(product,{...x.meta,targetCommitish:'main'},sha,h,x.digest),/identity/);
    assert.throws(()=>checkRelease(product,{...x.meta,assets:[...x.meta.assets,x.meta.assets[0]]},sha,h,x.digest),/changed/);
    await writeFile(join(x.dir,x.n.apk),'bad');await assert.rejects(verifyDownloads(product,x.dir,x.ci,x.meta,sha,x.digest),/byte verification/);
});
test('only dedicated download-bucket config is accepted; no runtime fallback',()=>{
    const e={R2_DOWNLOAD_BUCKET:'studev-download',R2_DOWNLOAD_ENDPOINT:'https://'+ '1'.repeat(32)+'.r2.cloudflarestorage.com',R2_DOWNLOAD_ACCESS_KEY:'test-key',R2_DOWNLOAD_SECRET_KEY:'test-secret'};
    admitStore(product,e);for(const bad of [{...e,R2_DOWNLOAD_BUCKET:'studev-submissions'},{...e,R2_DOWNLOAD_ENDPOINT:'https://unrelated.invalid'},{STORAGE_R2_ACCESS_KEY_ID:'a',STORAGE_R2_SECRET_ACCESS_KEY:'b'}])assert.throws(()=>admitStore(product,bad),/dedicated/);
});
test('feed advancement requires the verified full package and forbids downgrade/same-version replacement',async t=>{
    const x=await bundle(t),f=x.files.get(x.n.full);checkedFeed(product,x.feed,hash(f),f.length);notDowngrade(product,x.feed,hash(f));
    assert.throws(()=>checkedFeed(product,x.feed,hash(f),f.length+1),/full package/);
    assert.throws(()=>notDowngrade(product,x.feed,'2'.repeat(64)),/different full/);
    assert.throws(()=>notDowngrade(product,{Assets:[{...x.feed.Assets[0],Version:'99.0.0'}]},hash(f)),/downgrade/);
});
test('failed website and cross-origin campus resources never allow the stable feed',async t=>{
    const x=await bundle(t), entry=product.campusOrigin+'/campus-release-v5.json';
    const app={android:{...product.android,versionName:product.version},campus_entry:entry};
    const campus={version:'v5-r123',base:'/data/edition',knowledge_base:'/knowledge/edition',formats:{wayfind:'wayfind-graph/2',twin:'njupt-twin/2',search:'wasm-search-bundle-v6'}};
    const urls=[];const read=async u=>{urls.push(u);return u.includes('/app-release.json')?app:u===entry?campus:u.includes('releases.win.json')?x.feed:{ready:true}};
    await checkLive(product,x.feed.Assets[0].SHA256,read);assert.equal(urls.length,5);
    app.android.versionName='0.1.0';await assert.rejects(checkLive(product,x.feed.Assets[0].SHA256,read),/website/);
    app.android.versionName=product.version;campus.base='https://untrusted.invalid';await assert.rejects(checkLive(product,x.feed.Assets[0].SHA256,read),/campus resource/);
});

test('the local command never stages or publishes and CI puts the updater last', async () => {
    const local=await readFile(new URL('../../../scripts/release/release.ps1',import.meta.url),'utf8');
    assert.doesNotMatch(local,/Invoke-Store|put\.mjs|prune\.mjs|local\.cloudflare|--draft=false/);
    assert.doesNotMatch(local,/gh release upload|gh workflow run/);
    assert.match(local,/Local release stage/);
    const cloud=await readFile(new URL('../../../.github/workflows/release-downloads.yml',import.meta.url),'utf8');
    assert.match(cloud,/environment: studev-downloads/); assert.doesNotMatch(cloud,/STORAGE_R2_|account_id|password/);
    const ordered=['cloud-inputs.py receipt','cloud-distribution.mjs verify','Verify the dedicated download-store','gh release edit','workflows/deploy.yml/dispatches','gh run watch','cloud-distribution.mjs feed','windows/releases.win.json'];
    let position=-1; for(const mark of ordered){position=cloud.indexOf(mark,position+1);assert.ok(position>=0,mark);}
});
