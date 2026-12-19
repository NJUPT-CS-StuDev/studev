"""Inspect APK bytes without running them; production always uses the existing Android update key."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import zipfile

PUBLISHED = '00963aba80875f31e7cb560531351861db799b5c9c157a714864b3152f546456'


def require(ok, why):
    if not ok:
        raise ValueError(why)


def inspect(apk, snapshot, signed, expected=None):
    p=json.loads(Path('product.json').read_text())
    sdk=Path(os.environ['ANDROID_HOME'])/'build-tools'/'36.1.0'
    def run(name,*args):
        clean={k:v for k,v in os.environ.items() if k in ('JAVA_HOME','ANDROID_HOME','PATH','HOME','LANG','TMPDIR')}
        return subprocess.run([str(sdk/name),*map(str,args)],stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,env=clean)
    bad=run('aapt','dump','badging',apk)
    identity=f"package: name='{p['android']['applicationId']}' versionCode='{p['android']['versionCode']}' versionName='{p['version']}'"
    require(not bad.returncode and bad.stdout.startswith(identity) and f"sdkVersion:'{p['android']['minSdk']}'" in bad.stdout.splitlines(), 'APK identity/SDK mismatch')
    require(not run('zipalign','-c','-P','16','4',apk).returncode,'APK not 16K page aligned')
    with zipfile.ZipFile(apk) as z:
        names=z.namelist()
        require(len(names)==len(set(names)) and len(names) < 200000, 'duplicate APK entry')
        for n in ['classes.dex','AndroidManifest.xml','assets/dexopt/baseline.prof','assets/dexopt/baseline.profm','lib/arm64-v8a/libstudev_core.so']:
            require(z.getinfo(n).file_size > 0, 'missing release payload: '+n)
        require(z.getinfo('assets/data/release.json').file_size < 5_000_000, 'unexpected campus manifest size')
        campus=json.loads(z.read('assets/data/release.json'))
        trusted=json.loads(Path(snapshot).read_text('utf-8'))
        require(campus.get('version') and z.read('assets/data/version.txt').decode().strip()==campus['version'] and
                all(campus.get(k)==trusted.get(k) for k in ('version','base','map_base','knowledge_base','search_base','texts_base','formats')), 'wrong bundled campus snapshot')
        if not signed:
            require(not any(re.match(r'(?i)^META-INF/[^/]+\.(RSA|EC|DSA|SF)$',n) for n in names),'input already has a v1 signature')
    info=run('apksigner','verify','--verbose','--print-certs',apk)
    if signed:
        certs=re.findall(r'^Signer #\d+ certificate SHA-256 digest:\s*([a-fA-F0-9]{64})\s*$',info.stdout,re.M)
        require(info.returncode==0 and [c.lower() for c in certs]==[expected] and
                re.search(r'Verified using v[23] scheme[^\n]*:\s*true\b',info.stdout), 'wrong signing identity or invalid APK signature')
    else:
        require(info.returncode!=0 and 'DOES NOT VERIFY' in info.stdout, 'unexpected signed or unreadable input')


def sign(src,dst,snapshot,ks,rehearsal):
    password=os.environ.get('KS_PASSWORD')
    require(password and Path(ks).is_file() and not Path(dst).exists(),'missing signing material or output not fresh')
    if not rehearsal:
        require(os.environ.get('GITHUB_REF')=='refs/heads/main' and os.environ.get('GITHUB_EVENT_NAME')=='workflow_dispatch'
                and os.environ.get('GITHUB_WORKFLOW_REF')=='NJUPT-CS-StuDev/studev/.github/workflows/release-prepare.yml@refs/heads/main','wrong production signing context')
    label='studev'
    der=subprocess.check_output(['keytool','-exportcert','-storetype','PKCS12','-keystore',ks,'-alias',label,'-storepass:env','KS_PASSWORD'])
    cert=hashlib.sha256(der).hexdigest()
    require((cert != PUBLISHED) if rehearsal else (cert == PUBLISHED),'certificate does not belong to this signing mode')
    inspect(src,snapshot,False)
    tool=Path(os.environ['ANDROID_HOME'])/'build-tools'/'36.1.0'/'apksigner'
    subprocess.run([str(tool),'sign','--ks',ks,'--ks-type','PKCS12','--ks-key-alias',label,'--ks-pass','env:KS_PASSWORD','--key-pass','env:KS_PASSWORD','--v4-signing-enabled','false','--out',dst,src],check=True)
    inspect(dst,snapshot,True,cert)
    if rehearsal: print('Rehearsal signature only; the official signer would reject this identity.')


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('action',choices=['unsigned','official','sign','rehearse']);ap.add_argument('apk');ap.add_argument('snapshot')
    ap.add_argument('--keystore');ap.add_argument('--out')
    a=ap.parse_args()
    if a.action in ('sign','rehearse'): sign(a.apk,a.out,a.snapshot,a.keystore,a.action=='rehearse')
    else: inspect(a.apk,a.snapshot,a.action=='official',PUBLISHED)
