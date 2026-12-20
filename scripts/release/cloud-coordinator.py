"""Coordinate exact-main release workflows without inheriting any deployment secrets."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time


def inputs_module():
    spec = importlib.util.spec_from_file_location('cloud_inputs', Path(__file__).with_name('cloud-inputs.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


g = inputs_module()
WORKFLOW = '.github/workflows/release-version.yml'
ANDROID = 'release-inputs.yml'
WINDOWS = 'windows-candidate.yml'
CI = 'ci.yml'
PREPARE = 'release-prepare.yml'
DISTRIBUTE = 'release-downloads.yml'
POLL = 25
LIMIT = 270 * 60


def current_context(environ, checked_out):
    revision = environ['GITHUB_SHA']
    g.require(g.SHA.fullmatch(revision) and revision == checked_out and environ['GITHUB_REPOSITORY'] == g.REPO and
              environ['GITHUB_REF'] == 'refs/heads/main' and environ['GITHUB_WORKFLOW_REF'] == g.REPO + '/' + WORKFLOW + '@refs/heads/main',
              'release coordinator is not on the exact trusted main checkout')
    event = environ['GITHUB_EVENT_NAME']
    g.require(event == 'push' or (event == 'workflow_dispatch' and environ.get('RETRY_REVISION') == revision),
              'retry must explicitly name the exact latest authorized version revision')
    return revision


def head(revision):
    g.require(g.api('git/ref/heads/main')['object']['sha'] == revision, 'main moved; do not stage, publish or advance the feed')


def exact(meta, workflow, wid, revision, event):
    return (meta.get('workflow_id') == wid and meta.get('path') == '.github/workflows/' + workflow and
            meta.get('head_branch') == 'main' and meta.get('head_sha') == revision and meta.get('event') == event and
            meta.get('repository', {}).get('full_name') == g.REPO and
            (meta.get('head_repository') or {}).get('full_name') == g.REPO)


def dispatch(workflow, ref, parameters):
    # GitHub API 2026-03-10 returns a specific run ID. Never infer it from the newest queued run.
    body = json.dumps({'ref':ref, 'inputs':parameters})
    result = json.loads(subprocess.check_output(['gh','api','--method','POST','-H','X-GitHub-Api-Version: 2026-03-10',
        'repos/' + g.REPO + '/actions/workflows/' + workflow + '/dispatches','--input','-'], input=body, text=True))
    run_id = result.get('workflow_run_id')
    g.require(type(run_id) is int and run_id > 0, 'GitHub did not return a workflow dispatch receipt')
    return run_id


class Pipeline:
    def __init__(self, revision):
        self.rev, self.until, self.ids = revision, time.monotonic() + LIMIT, {}

    def workflow_id(self, name):
        if name not in self.ids:
            w = g.api('actions/workflows/' + name)
            g.require(w['path'] == '.github/workflows/' + name and w['state'] == 'active', 'unexpected or disabled workflow ' + name)
            self.ids[name] = w['id']
        return self.ids[name]

    def history(self, workflow, event):
        wid = self.workflow_id(workflow)
        rows = g.api(f'actions/workflows/{wid}/runs?branch=main&head_sha={self.rev}&event={event}&per_page=30')['workflow_runs']
        return [x for x in rows if exact(x,workflow,wid,self.rev,event)]

    def artifacts(self, run_id, names):
        if not names:
            return True
        rows = g.api(f'actions/runs/{run_id}/artifacts?per_page=100')
        g.require(rows['total_count'] <= 100, 'artifact list truncated')
        def valid(a):
            w=a.get('workflow_run') or {}
            return not a.get('expired') and g.HASH.fullmatch(a.get('digest') or '') and w.get('id')==run_id and w.get('head_sha')==self.rev and w.get('head_branch')=='main'
        return all(sum(a['name']==name and bool(valid(a)) for a in rows['artifacts'])==1 for name in names)

    def choose(self, workflow, names=(), *, event='workflow_dispatch'):
        for row in self.history(workflow,event):
            if row['status'] != 'completed':
                return row['id']
            if row['conclusion']=='success' and self.artifacts(row['id'],names):
                return row['id']
        return None

    def start(self, workflow, parameters, names=()):
        # Inputs are data; starting each fixed reviewed workflow is the only write action here.
        chosen = self.choose(workflow,names)
        if chosen:
            print(f'{workflow}: use exact GitHub run {chosen}',flush=True)
            return chosen
        head(self.rev)
        run_id = dispatch(workflow,'main',parameters)
        print(f'{workflow}: dispatched {run_id}',flush=True)
        return run_id

    def idle(self):
        g.require(time.monotonic()<self.until,'timed out waiting for exact cloud workflow receipts')
        time.sleep(POLL)

    def wait(self, workflow, run_id, names=(), event='workflow_dispatch'):
        wid=self.workflow_id(workflow)
        while True:
            head(self.rev)
            row = g.api(f'actions/runs/{run_id}')
            g.require(row['id']==run_id and exact(row,workflow,wid,self.rev,event),'wrong dispatched commit, source, ref, event or workflow')
            if row['status']=='completed':
                g.checked_run(row,run_id,wid,'.github/workflows/'+workflow,self.rev,event)
                g.require(self.artifacts(run_id,names),'required cloud run artifacts missing/expired')
                print(f'{workflow}: successful exact run {run_id}',flush=True)
                return run_id
            self.idle()

    def ci(self):
        names = ['studev-cli-'+r for r in ('ubuntu-24.04','ubuntu-24.04-arm','windows-2025','macos-26','macos-26-intel')]
        for _ in range(8):
            history=self.history(CI,'push')
            if history:
                return self.wait(CI,history[0]['id'],names,event='push')
            head(self.rev)
            self.idle()
        raise ValueError('the authorized revision never produced its main push CI run')

    def receipts(self, run_id, expected_name):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp)/'receipt'
            g.artifact(run_id,expected_name,target,self.rev)
            g.require([p.name for p in target.iterdir()] == ['receipt.json'], 'unexpected staging receipt files')
            rec = json.loads((target/'receipt.json').read_text())
            g.require(rec['revision']==self.rev and rec['prepareRun']==run_id and re_hash(rec['manifest']),
                      'staging receipt does not bind the manifest, authorized revision and preparation run')
            return rec['manifest']

    def execute(self, product):
        receipt_name = 'cloud-release-receipt-'+self.rev
        tag = 'v'+product['version']
        # If publication stopped between GitHub and the site/feed, recover only from the already authenticated draft.
        published = g.api('releases/latest')['tag_name']
        g.require(g.version_tuple(product['version'])>=g.version_tuple(published.removeprefix('v')), 'refusing to release an older version')
        if tag == published:
            g.require(g.api('commits/'+tag)['sha']==self.rev,'the public version is already attached to another commit')
        finished=self.choose(DISTRIBUTE)
        if finished:
            self.wait(DISTRIBUTE,finished)
            return
        prepared=self.choose(PREPARE,[receipt_name])
        if prepared is None:
            g.require(tag!=published,'public release has no surviving authenticated preparation receipt; no automatic recovery')
            android='studev-unsigned-'+self.rev
            windows=['studev-windows-candidate-'+self.rev,'windows-public-inputs-'+self.rev]
            android_run=self.start(ANDROID,{},[android])
            windows_run=self.start(WINDOWS,{},windows)
            ci_run=self.ci()
            self.wait(ANDROID,android_run,[android])
            self.wait(WINDOWS,windows_run,windows)
            prepared=self.start(PREPARE,{'revision':self.rev,'android_run':str(android_run),'windows_run':str(windows_run),'ci_run':str(ci_run)},[receipt_name])
        self.wait(PREPARE,prepared,[receipt_name])
        manifest=self.receipts(prepared,receipt_name)
        # Recheck the protected production settings just before the only publication-capable run is requested.
        head(self.rev)
        g.env_guard()
        run_id=self.start(DISTRIBUTE,{'revision':self.rev,'prepare_run':str(prepared),'manifest_sha256':manifest})
        self.wait(DISTRIBUTE,run_id)


def re_hash(s):
    return isinstance(s,str) and g.HASH.fullmatch('sha256:'+s) is not None


def main():
    mode, = sys.argv[1:]
    revision = current_context(os.environ,subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip())
    product,changed = g.release_intent()
    if mode == 'intent':
        with open(os.environ['GITHUB_OUTPUT'],'a') as out:
            print('changed='+str(changed).lower(),file=out)
        if not changed:
            print('No version transition; no builds, signing, staging or publication were dispatched.')
            return
    g.require(changed,'no explicit product version transition')
    head(revision)
    g.env_guard()
    if mode == 'run':
        Pipeline(revision).execute(product)
    else:
        g.require(mode == 'intent','unsupported release coordinator mode')


if __name__ == '__main__':
    main()
