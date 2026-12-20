"""GitHub-only release wiring test; never eligible to release production assets."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import types

HERE=Path(__file__).absolute().parent
REPO='NJUPT-CS-StuDev/studev'
BRANCH='release/pipeline-rehearsal'
FENCE='release/pipeline-head-fixture'
SHA=os.environ['GITHUB_SHA']
PREPARED=['cloud-release-receipt-'+SHA]
NAMES=['studev-unsigned-'+SHA,'studev-windows-candidate-'+SHA,'windows-public-inputs-'+SHA]
CLI=['studev-cli-'+r for r in ['ubuntu-24.04','ubuntu-24.04-arm','windows-2025','macos-26','macos-26-intel']]
IDS={
    'android':(50518460544,17321614587,'9f40ce4f240683a46798a27e5551aa348851a1e0','ae20d1aa7fc2ce4afd642e031a70d8152bbab5e97f8e3c8590e883e73c458185'),
    'windows':(50511835688,17319468064,'822acb35c677cae71705f286b8e70238332e85ca','9d81bb778205d331c95b7496294620c45611fd9be9b0ce58e0d695eebe8e8457'),
    'snapshot':(50511835688,17318983820,'822acb35c677cae71705f286b8e70238332e85ca','97f6b82c7f9f85bcb1a760234f76952e0a5825c10e7725f328818dffb65b29ad')
}


def module(name,path,changes):
    p=HERE/path
    m=types.ModuleType(name)
    m.__file__=str(p)
    code=p.read_text('utf-8')
    for a,b in changes.items():
        if a not in code: raise ValueError('unexpected rehearsal source structure: '+a)
        code=code.replace(a,b)
    exec(compile(code,str(p),'exec'),m.__dict__)
    return m


if os.environ['GITHUB_REPOSITORY']!=REPO or os.environ['GITHUB_REF']!='refs/heads/'+BRANCH:
    raise SystemExit('Test harness not permitted outside its isolated branch')


g=module('rehearsal_inputs','cloud-inputs.py',{"'main'":repr(BRANCH), "'git/ref/heads/main'":repr('git/ref/heads/'+BRANCH)})
r=module('rehearsal_coordinator','cloud-coordinator.py',{"'main'":repr(BRANCH), "'git/ref/heads/main'":repr('git/ref/heads/'+BRANCH),
    'branch=main':'branch='+BRANCH, "'refs/heads/main'":repr('refs/heads/'+BRANCH), "'@refs/heads/main'":repr('@refs/heads/'+BRANCH),
    "'release-inputs.yml'":"'ci.yml'", "'windows-candidate.yml'":"'data.yml'", "'release-prepare.yml'":"'deploy.yml'", "'release-downloads.yml'":"'platform-state.yml'",'.github/workflows/release-version.yml':'.github/workflows/pipeline-rehearsal.yml'})
r.g=g

# Replace the production-environment settings gate in the harness only. Test actions use no deployment environment or repository tokens other than github.token.
g.env_guard=lambda: g.require(g.api('git/ref/heads/'+BRANCH)['object']['sha']==SHA,'isolated branch moved')


def materialize(key,dest):
    run,aid,rev,digest=IDS[key]
    a=g.api('actions/artifacts/'+str(aid))
    assert a['digest']=='sha256:'+digest and not a['expired'] and a['workflow_run']['id']==run and a['workflow_run']['head_sha']==rev
    with tempfile.TemporaryDirectory() as tmp:
        z=Path(tmp)/'fixture.zip'
        with z.open('xb') as out:
            subprocess.run(['gh','api',f'repos/{REPO}/actions/artifacts/{aid}/zip'],stdout=out,check=True)
        assert g.digest(z)==digest
        g.unpack(z,dest)
    print(f'Verified immutable {key} fixture from prior commit {rev}, run {run}; not a new native production artifact.')


def native_prepare():
    values=json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text())['inputs']
    assert values['revision']==SHA
    dest=Path(os.environ['RUNNER_TEMP'])/'chain'
    dest.mkdir()
    for key,w,event,names in [('android_run',r.ANDROID,'workflow_dispatch',NAMES[:1]),('windows_run',r.WINDOWS,'workflow_dispatch',NAMES[1:]),('ci_run',r.CI,'push',CLI)]:
        for n in names:
            run=int(values[key])
            g.live_run(run,w,SHA,event)
            g.artifact(run,n,dest/n,SHA)
    android=dest/NAMES[0]
    windows=dest/NAMES[1]
    snapshot=dest/NAMES[2]/'windows-public-inputs.tar'
    subprocess.run([sys.executable,'scripts/release/cloud-snapshot.py',str(snapshot),str(android/'snapshot.json'),str(windows/'campus.zip')],check=True)
    # Existing native fixtures were built at 6.1.6. The dummy coordinator version intentionally is not the APK version.
    subprocess.run(['git','show','d3cd38d4249a79fb81d690c8aff215fd7cefc81c:product.json'],check=True,stdout=(dest/'product.json').open('w',encoding='utf-8'))
    tool=HERE/'cloud-apk.py'
    temp=dest/'one-off.p12'
    secret=subprocess.check_output(['openssl','rand','-hex','32'],text=True).strip()
    child=dict(os.environ,KS_PASSWORD=secret)
    subprocess.run(['keytool','-genkeypair','-noprompt','-storetype','PKCS12','-keystore',str(temp),'-storepass:env','KS_PASSWORD',
                    '-keypass:env','KS_PASSWORD','-alias','studev','-keyalg','RSA','-keysize','2048','-validity','2','-dname','CN=Temporary packaging test'],
                   env=child,check=True)
    out=dest/'test-only.apk'
    command=[sys.executable,str(tool)]
    base=[str(android/'unsigned.apk'),str(android/'snapshot.json')]
    subprocess.run(command+['rehearse']+base+['--keystore',str(temp),'--out',str(out)],cwd=dest,env=child,check=True)
    temp.unlink()
    assert subprocess.run(command+['official',str(out),base[1]],cwd=dest,capture_output=True).returncode!=0
    manifest=hashlib.sha256(
        ('\n'.join([g.digest(out),g.digest(windows/'campus.zip'),g.digest(android/'snapshot.json'),SHA])).encode()).hexdigest()
    print('Native archived data manifests matched exactly and the ephemeral signature was rejected as official.')
    (Path(os.environ['RUNNER_TEMP'])/'receipt.json').write_text(json.dumps({'revision':SHA,'prepareRun':int(os.environ['GITHUB_RUN_ID']),'manifest':manifest})+'\n')


def distribution():
    values=json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text())['inputs']
    assert values['revision']==SHA
    run=int(values['prepare_run'])
    g.live_run(run,r.PREPARE,SHA,'workflow_dispatch')
    expected=r.Pipeline(SHA).receipts(run,PREPARED[0])
    g.require(expected==values['manifest_sha256'],'staged proof mismatch; refusing mock first and only publication')
    path=Path(os.environ['RUNNER_TEMP'])/'test-publication.json'
    path.write_text(json.dumps({'revision':SHA,'run':int(os.environ['GITHUB_RUN_ID']),'manifest':expected})+'\n')
    print('Authenticated proof verified. No Github Release, tag, signing environment, website or R2 publication performed.')


def orchestrate():
    # Production gate on the actual checkout and deliberate fixture version transition, not just text fixtures.
    assert r.current_context(os.environ,subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip())==SHA
    product,changes=g.release_intent()
    assert changes and product['version']=='98.0.1'
    p=r.Pipeline(SHA)
    p.execute(product)
    positive=[x['id'] for x in p.history(r.DISTRIBUTE,'workflow_dispatch') if x['conclusion']=='success']
    assert len(positive)==1
    assert p.artifacts(positive[0],['test-only-publication-'+SHA])
    p.execute(product)
    assert [x['id'] for x in p.history(r.DISTRIBUTE,'workflow_dispatch') if x['conclusion']=='success']==positive
    print(f'Matching revision dispatched and verified once only: {positive[0]}.')
    prepared=p.choose(r.PREPARE,PREPARED)
    assert prepared
    wrong=r.dispatch(r.DISTRIBUTE,BRANCH,{'revision':SHA,'prepare_run':str(prepared),'manifest_sha256':'0'*64})
    try:
        p.wait(r.DISTRIBUTE,wrong)
    except ValueError as e:
        assert 'unsuccessful upstream run' in str(e),str(e)
    else:
        raise AssertionError('same-SHA bad proof unexpectedly passed')
    assert not p.artifacts(wrong,['test-only-publication-'+SHA])
    print(f'Real downstream run {wrong} rejected the intentionally wrong digest for the same SHA; no mock publication artifact created.')


def move_fence():
    def same_head(rev):
        assert g.api('git/ref/heads/'+FENCE)['object']['sha']==rev,'isolated head moved'
    path=Path(os.environ['RUNNER_TEMP'])/'test-fence-ready'
    same_head(SHA)
    path.write_text(SHA+'\n')
    print('Isolated fence originally resolves to the same exact SHA and is ready to advance independently.')


def prove_moved():
    path='git/ref/heads/'+FENCE
    def test_head(rev):
        g.require(g.api(path)['object']['sha']==rev,'main moved; do not stage, publish or advance the feed')
    expected=time.monotonic()+360
    while g.api(path)['object']['sha']==SHA:
        if time.monotonic()>expected: raise ValueError('fixture head did not move within six minutes')
        time.sleep(6)
    r.head=test_head
    pipeline=r.Pipeline(SHA)
    pipeline.choose=lambda *args,**kwargs: None
    def forbidden(*args,**kwargs):
        raise AssertionError('stale revision attempted dispatch')
    r.dispatch=forbidden
    try:
        pipeline.start(r.DISTRIBUTE,{'revision':SHA})
    except ValueError as e:
        assert 'main moved' in str(e)
    else:
        raise AssertionError('stale release unexpectedly allowed')
    print('Verified real independent ref movement in GitHub; the same stale release stops before sending any dispatch.')


mode,*args=sys.argv[1:]
if mode=='fixture': materialize(args[0],Path(args[1]))
elif mode=='prepare': native_prepare()
elif mode=='distribute': distribution()
elif mode=='orchestrate': orchestrate()
elif mode=='fence-ready': move_fence()
elif mode=='prove-moved': prove_moved()
else: raise RuntimeError('unknown test step')
