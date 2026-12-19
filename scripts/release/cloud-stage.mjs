// Stage, never publish. The distribution workflow independently rechecks the exact protected main run and bytes.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync, statSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { distributionNames, checkManifest, checkedFeed, checkRelease } from './cloud-distribution.mjs';
import p from '../../product.json' with {type:'json'};
const run=(...args)=>execFileSync('gh',args,{encoding:'utf8'});
const api=(path)=>JSON.parse(run('api','repos/'+p.repository+'/'+path));
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const [dir, revision]=process.argv.slice(2), names=distributionNames(p), tag='v'+p.version;
const fence=()=>execFileSync('python',['scripts/release/cloud-inputs.py','fence','--revision',revision],{stdio:'inherit'});
fence();
if(readdirSync(dir).sort().join('\n')!==[...names.all].sort().join('\n')) throw Error('Unexpected input files');
const sums=names.all.map(n=>sha(join(dir,n))+'  '+n).join('\n')+'\n';
writeFileSync(join(dir,'SHA256SUMS'),sums,{flag:'wx'});
const digest=sha(join(dir,'SHA256SUMS')), hashes=checkManifest(p,Buffer.from(sums),digest);
checkedFeed(p,JSON.parse(readFileSync(join(dir,names.feed))),hashes.get(names.full),statSync(join(dir,names.full)).size);
const inventory=new Map([...hashes,['SHA256SUMS',digest]]);
const read=()=>JSON.parse(run('release','view',tag,'--repo',p.repository,'--json','tagName,isDraft,isPrerelease,targetCommitish,assets'));
const pre=JSON.parse(run('release','list','--repo',p.repository,'--limit','100','--json','tagName,isDraft')).find(r=>r.tagName===tag);
if(!pre){
    const refs=api('git/matching-refs/tags/'+tag);
    if(refs.some(r=>r.ref==='refs/tags/'+tag)) throw Error('Refusing to reuse an existing tag');
    run('release','create',tag,'--repo',p.repository,'--draft','--target',revision,'--title','StuDev '+p.version,'--notes','StuDev '+p.version);
}
const draft=read();
if(!draft.isDraft || draft.isPrerelease || draft.targetCommitish!==revision || draft.tagName!==tag) throw Error('Existing release is not a draft for this commit');
const remaining=new Map(inventory);
for(const asset of draft.assets){
    if(asset.state!=='uploaded' || !remaining.has(asset.name) || asset.digest!=='sha256:'+remaining.get(asset.name)) throw Error('Refusing to overwrite an existing asset');
    remaining.delete(asset.name);
}
fence();
if(remaining.size) run('release','upload',tag,'--repo',p.repository,...[...remaining.keys()].map(n=>join(dir,n)));
const staged=read();
if(!staged.isDraft) throw Error('Unexpected publication during staging');
checkRelease(p,staged,revision,hashes,digest);
fence();
writeFileSync(join(process.env.RUNNER_TEMP,'receipt.json'),JSON.stringify({revision,prepareRun:Number(process.env.GITHUB_RUN_ID),manifest:digest})+'\n',{flag:'wx'});
appendFileSync(process.env.GITHUB_STEP_SUMMARY,`Unpublished official draft **${tag}** verified.\n\n- revision: \`${revision}\`\n- manifest_sha256: \`${digest}\`\n\nNo website, release or update feed was published. Dispatch the existing protected distribution workflow with this exact receipt and preparation run \`${process.env.GITHUB_RUN_ID}\`.\n`);
