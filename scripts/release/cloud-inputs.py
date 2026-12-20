"""Fetch GitHub-hosted immutable release inputs. Treat all artifact names and bytes as data."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import tempfile
import zipfile

REPO = 'NJUPT-CS-StuDev/studev'
WORKFLOW = '.github/workflows/release-prepare.yml'
SHA = re.compile('[a-f0-9]{40}')
HASH = re.compile('sha256:[a-f0-9]{64}')


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def api(path):
    return json.loads(subprocess.check_output(['gh', 'api', f'repos/{REPO}/' + path]))


def checked_run(meta, run_id, workflow_id, path, revision, event):
    require(type(run_id) == int and run_id > 0 and SHA.fullmatch(revision), 'invalid run identity')
    require(meta['id'] == run_id and meta['workflow_id'] == workflow_id and meta['path'] == path and
            meta['event'] == event and meta['head_branch'] == 'main' and meta['head_sha'] == revision and
            meta['repository']['full_name'] == REPO and meta['head_repository']['full_name'] == REPO and
            meta['status'] == 'completed' and meta['conclusion'] == 'success', 'wrong or unsuccessful upstream run')


def live_run(run_id, workflow, revision, event):
    w = api('actions/workflows/' + workflow)
    require(w['path'] == '.github/workflows/' + workflow, 'unexpected workflow file')
    checked_run(api('actions/runs/' + str(run_id)), run_id, w['id'], w['path'], revision, event)


def fence(revision, workflow=WORKFLOW):
    e = os.environ
    require(SHA.fullmatch(revision) and e['GITHUB_SHA'] == revision and e['GITHUB_REPOSITORY'] == REPO and
            e['GITHUB_REF'] == 'refs/heads/main' and e['GITHUB_EVENT_NAME'] == 'workflow_dispatch' and
            e['GITHUB_WORKFLOW_REF'] == REPO + '/' + workflow + '@refs/heads/main', 'not an official main dispatch')
    require(subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip() == revision and
            api('git/ref/heads/main')['object']['sha'] == revision, 'main changed; start a new candidate')


def main_rules():
    require(api('branches/main').get('protected') is True, 'main itself is not protected; a main-only deployment environment is not branch protection')
    # Active ruleset rules are public/repository metadata. Do not hand administration credentials to the signer.
    active = api('rules/branches/main?per_page=100')
    types = {r['type'] for r in active}
    require({'pull_request','deletion','non_fast_forward'} <= types, 'main needs effective PR, no-delete and no-force-push rules')
    checks = [c for r in active if r['type']=='required_status_checks' for c in r.get('parameters',{}).get('required_status_checks',[])]
    require(any(c.get('context')=='test' and c.get('integration_id')==15368 for c in checks), 'main must require the existing GitHub Actions test check')


def env_guard():
    main_rules()
    environment = api('environments/studev-signing')
    policy = environment['deployment_branch_policy']
    require(policy and policy['custom_branch_policies'], 'configure selected deployment branches on studev-signing')
    rules = api('environments/studev-signing/deployment-branch-policies')
    require(rules['total_count'] == 1 and rules['branch_policies'][0]['name'] == 'main' and
            rules['branch_policies'][0].get('type','branch') == 'branch', 'signing must admit only the main branch')


def digest(path):
    with open(path, 'rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def unpack(src, dest, limit=3_000_000_000):
    dest = Path(dest)
    dest.mkdir(parents=True, exist_ok=False)
    with zipfile.ZipFile(src) as z:
        seen, total = set(), 0
        for info in z.infolist():
            name = info.orig_filename.rstrip('/')
            parts = PurePosixPath(name).parts
            require(name and not name.startswith('/') and parts and '/' .join(parts) == name and
                    all(c not in ('..','.') and ':' not in c and '\\' not in c and
                        c.rstrip(' .') == c and all(ord(ch) >= 32 for ch in c) and not re.match(r'(?i)^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)', c)
                        for c in parts), 'unsafe artifact entry')
            require(not info.flag_bits & 1 and name.casefold() not in seen, 'duplicate/encrypted artifact entry')
            seen.add(name.casefold())
            mode = stat.S_IFMT(info.external_attr >> 16)
            require(mode in (0, stat.S_IFREG, stat.S_IFDIR), 'unexpected special file')
            total += info.file_size
            require(total <= limit, 'oversize artifact')
            target = dest.joinpath(*parts)
            if info.is_dir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with z.open(info) as r, target.open('xb') as w:
                    shutil.copyfileobj(r, w, 1024 * 1024)


def artifact(run, name, dest, revision):
    require(type(run) == int and run > 0 and re.fullmatch(r'[A-Za-z0-9.-]+', name), 'invalid artifact lookup')
    listing = api(f'actions/runs/{run}/artifacts?per_page=100')
    require(listing['total_count'] <= 100, 'artifact list truncated')
    rows = [a for a in listing['artifacts'] if a['name'] == name]
    require(len(rows) == 1, 'missing or ambiguous artifact: ' + name)
    a = rows[0]
    require(not a['expired'] and HASH.fullmatch(a['digest']) and a['workflow_run']['id'] == run and
            a['workflow_run']['head_sha'] == revision and a['workflow_run']['head_branch'] == 'main', 'wrong artifact identity')
    with tempfile.TemporaryDirectory() as d:
        archive = Path(d) / 'artifact.zip'
        with archive.open('xb') as out:
            subprocess.run(['gh','api',f'repos/{REPO}/actions/artifacts/{a["id"]}/zip'],stdout=out,check=True)
        require('sha256:' + digest(archive) == a['digest'], 'GitHub artifact SHA-256 mismatch')
        unpack(archive, dest)
    return a['id']


def previous_asset(tag, name, dest):
    require(re.fullmatch(r'v\d+\.\d+\.\d+', tag) and re.fullmatch(r'studev-\d+\.\d+\.\d+(?:-windows\.zip|\.apk)',name), 'invalid stable asset name')
    meta=api('releases/tags/'+tag)
    require(not meta['draft'] and not meta['prerelease'] and meta['tag_name']==tag,'not a stable release')
    found=[s for s in meta['assets'] if s['name']==name and s['state']=='uploaded']
    require(len(found)==1 and HASH.fullmatch(found[0]['digest']),'missing or duplicate stable asset')
    with Path(dest).open('xb') as f:
        subprocess.run(['gh','api','-H','Accept: application/octet-stream','repos/'+REPO+'/releases/assets/'+str(found[0]['id'])],check=True,stdout=f)
    require('sha256:'+digest(dest)==found[0]['digest'],'old stable package SHA-256 mismatch')


def version_tuple(v):
    require(isinstance(v, str) and re.fullmatch(r'(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)', v), 'invalid product version')
    return tuple(map(int, v.split('.')))


def release_transition(before, after):
    previous, current = version_tuple(before['version']), version_tuple(after['version'])
    old, new = before['android'], after['android']
    if previous == current:
        require(old['versionCode'] == new['versionCode'], 'Android versionCode changed without a product version increase')
        return False
    require(current > previous and type(old['versionCode']) is int and type(new['versionCode']) is int and
            0 < old['versionCode'] < new['versionCode'] <= 2_100_000_000, 'product version and Android versionCode must advance')
    require(before['repository'] == after['repository'] == REPO and
            old['applicationId'] == new['applicationId'] and before['windows']['packageId'] == after['windows']['packageId'],
            'release transition changes the installed app update identity')
    return True


def release_intent():
    p = json.loads(Path('product.json').read_text('utf-8'))
    previous = json.loads(subprocess.check_output(['git','show','HEAD^1:product.json'],encoding='utf-8'))
    return p, release_transition(previous,p)


def release_version():
    p = json.loads(Path('product.json').read_text('utf-8'))
    v = p['version']
    require(re.fullmatch(r'(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)',v), 'invalid semver')
    previous = api('releases/latest')
    last = previous['tag_name']
    require(not previous['draft'] and not previous['prerelease'] and re.fullmatch(r'v\d+\.\d+\.\d+',last) and
            tuple(map(int,v.split('.'))) > tuple(map(int,last[1:].split('.'))), 'must advance the real stable version')
    old = json.loads(subprocess.check_output(['git','show',last+':product.json'],text=True))
    require(old['version'] == last[1:] and p['android']['versionCode'] > old['android']['versionCode'] and
            p['android']['applicationId'] == old['android']['applicationId'] and
            p['windows']['packageId'] == old['windows']['packageId'], 'would break installed app update identity')
    return v, last


def main():
    p=argparse.ArgumentParser()
    p.add_argument('action', choices=['preflight','input','fence','unpack','previous','receipt','signing-guard'])
    p.add_argument('--revision', default=os.environ.get('GITHUB_SHA'))
    p.add_argument('--android', type=int);p.add_argument('--windows',type=int);p.add_argument('--ci',type=int)
    p.add_argument('--tag');p.add_argument('--run',type=int);p.add_argument('--name');p.add_argument('--dest');p.add_argument('--src')
    a=p.parse_args()
    if a.action == 'unpack':
        unpack(a.src,a.dest);return
    if a.action == 'receipt':
        fence(a.revision,'.github/workflows/release-downloads.yml')
        live_run(a.run,'release-prepare.yml',a.revision,'workflow_dispatch')
        with tempfile.TemporaryDirectory() as tmp:
            dst=Path(tmp)/'receipt'
            artifact(a.run,'cloud-release-receipt-'+a.revision,dst,a.revision)
            require([p.name for p in dst.iterdir()]==['receipt.json'],'unexpected preparation receipt')
            rec=json.loads((dst/'receipt.json').read_text())
            require(rec['revision']==a.revision and rec['prepareRun']==a.run and
                    rec['manifest']==os.environ['MANIFEST_SHA256'] and re.fullmatch('[a-f0-9]{64}',rec['manifest']),'wrong preparation receipt')
        return
    fence(a.revision)
    if a.action in ('signing-guard','preflight'):
        env_guard()
        require(release_intent()[1], 'no explicit product version transition at this exact main revision')
    if a.action == 'preflight':
        for r,w,e in [(a.android,'release-inputs.yml','workflow_dispatch'),(a.windows,'windows-candidate.yml','workflow_dispatch'),(a.ci,'ci.yml','push')]:
            live_run(r,w,a.revision,e)
        version, previous = release_version()
        with open(os.environ['GITHUB_OUTPUT'],'a') as out:
            print(f'version={version}\nprevious={previous}',file=out)
    if a.action == 'previous': previous_asset(a.tag,a.name,a.dest)
    if a.action == 'input':
        artifact(a.run,a.name,a.dest,a.revision)


if __name__ == '__main__':
    main()
