import importlib.util, io, json, os, stat, tempfile, unittest, zipfile, tarfile, subprocess, hashlib, sys
from pathlib import Path
from unittest.mock import patch
def load(name):
    spec=importlib.util.spec_from_file_location(name, Path(__file__).with_name(name+'.py'))
    mod=importlib.util.module_from_spec(spec); spec.loader.exec_module(mod);return mod
g=load('cloud-inputs'); a=load('cloud-apk')
REV='a'*40
RULES=[{'type':t} for t in ('pull_request','deletion','non_fast_forward')]+[{'type':'required_status_checks','parameters':{'required_status_checks':[{'context':'test','integration_id':15368}]}}]
class Checks(unittest.TestCase):
    def test_run_requires_exact_repo_sha_event_main_workflow(self):
        meta={'id':11,'workflow_id':9,'path':'x','head_branch':'main','head_sha':REV,'event':'workflow_dispatch','repository':{'full_name':g.REPO},'head_repository':{'full_name':g.REPO},'status':'completed','conclusion':'success'}
        g.checked_run(meta,11,9,'x',REV,'workflow_dispatch')
        for key,value in [('id',12),('event','pull_request'),('path','foreign'),('head_sha','b'*40),('head_repository',{'full_name':'other/repo'}),('head_branch','fix'),('status','in_progress'),('conclusion','cancelled')]:
            with self.subTest(k=key), self.assertRaises(ValueError): g.checked_run(meta|{key:value},11,9,'x',REV,'workflow_dispatch')
    def test_zip_rejects_escape_alias_and_symlink(self):
        for names in [('../outside',),('/absolute',),('D:/abs',),('a\\b',),('a','A'),('CON',),('x.',),('L',)]:
            with self.subTest(names=names), tempfile.TemporaryDirectory() as tmp:
                root=Path(tmp); zz=root/'z'
                with zipfile.ZipFile(zz,'w') as z:
                    for n in names:
                        item=zipfile.ZipInfo(n)
                        if n=='L':item.external_attr=(stat.S_IFLNK|0o777)<<16
                        z.writestr(item,b'x')
                with self.assertRaises(ValueError):g.unpack(zz,root/'out')
    def test_file_digest_and_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            with zipfile.ZipFile(root/'z','w') as z:z.writestr('nested/data','test')
            g.unpack(root/'z',root/'out');self.assertEqual((root/'out/nested/data').read_bytes(),b'test')
            with self.assertRaises(FileExistsError):g.unpack(root/'z',root/'out')
    def test_empty_wildcard_or_tag_environment_is_refused(self):
        for rules in [[],[{'name':'*','type':'branch'}],[{'name':'main','type':'tag'}],[{'name':'main','type':'branch'},{'name':'next','type':'branch'}]]:
            with patch.object(g,'api',side_effect=[{'protected':True},RULES,{ 'deployment_branch_policy':{'custom_branch_policies':True}, 'protection_rules':[{'type':'required_reviewers','reviewers':[{'type':'User','reviewer':{'id':1}}]}] },{'total_count':len(rules),'branch_policies':rules}]):
                with self.assertRaises(ValueError):g.env_guard()
        with patch.object(g,'api',side_effect=[{'protected':True},RULES,{ 'deployment_branch_policy':{'custom_branch_policies':True}, 'protection_rules':[{'type':'required_reviewers','reviewers':[{'type':'User','reviewer':{'id':1}}]}] },{'total_count':1,'branch_policies':[{'name':'main','type':'branch'}]}]):g.env_guard()
    def test_signing_rejects_main_only_environment_without_a_real_reviewer(self):
        for rules in [[],[{'type':'branch_policy'}],[{'type':'required_reviewers','reviewers':[]}],[{'type':'required_reviewers','reviewers':[{'type':'User','reviewer':None}]}]]:
            with patch.object(g,'api',side_effect=[{'protected':True},RULES,{'deployment_branch_policy':{'custom_branch_policies':True},'protection_rules':rules}]),self.assertRaisesRegex(ValueError,'environment reviewer'):g.env_guard()
    def test_unprotected_main_is_rejected_before_signing_environment_access(self):
        with patch.object(g,'api',return_value={'protected':False}) as req:
            with self.assertRaisesRegex(ValueError,'main itself is not protected'):g.env_guard()
            req.assert_called_once_with('branches/main')
    def test_unrelated_protection_or_spoofable_check_does_not_admit_signing(self):
        for rules in [[],[{'type':'deletion'}],RULES[:-1],RULES[:-1]+[{'type':'required_status_checks','parameters':{'required_status_checks':[{'context':'test'}]}}]]:
            with patch.object(g,'api',side_effect=[{'protected':True},rules]),self.assertRaises(ValueError):g.env_guard()
    def test_native_archive_snapshot_and_chinese_graph_path(self):
        snap={'version':'v5-r9','map_base':'/space/v5-r9','formats':{'search':'s','twin':'t','wayfind':'w'},'built_at':'2026-12-19T16:01:01.000Z','all':[],'core':{},'offline':[]}
        graph=b'{"graph":true}'
        archived={'.data/campus-release.json':json.dumps(snap).encode(), 'public/space/v5-r9/仙林/network.json':graph, 'node_modules/.cache/parity/navigation.json':json.dumps({'graphSha':hashlib.sha256(graph).hexdigest()}).encode()}
        tool=Path(__file__).with_name('cloud-snapshot.py').resolve()
        with tempfile.TemporaryDirectory() as tmp:
            d=Path(tmp);(d/'product.json').write_text(json.dumps({'campus':{'id':'仙林'}}));(d/'same.json').write_text(json.dumps(snap))
            with tarfile.open(d/'fixture.tar','w') as t:
                for n,data in archived.items():
                    inf=tarfile.TarInfo(n);inf.size=len(data);t.addfile(inf,io.BytesIO(data))
            bundled={k:v for k,v in snap.items() if k not in ('all','core','offline')};bundled['built_at']='2026-12-20T00:01:01+08:00'
            def run():
                with zipfile.ZipFile(d/'campus.zip','w') as z:z.writestr('release.json',json.dumps(bundled))
                return subprocess.run([sys.executable,str(tool),'fixture.tar','same.json','campus.zip'],cwd=d,capture_output=True)
            self.assertEqual(run().returncode,0)
            bundled['built_at']='2026-12-20T00:01:02+08:00'
            self.assertNotEqual(run().returncode,0)
    def test_distribution_receipt_binds_preparation_revision_run_and_manifest(self):
        receipt={'revision':REV,'prepareRun':16,'manifest':'9'*64}
        for extra,okay in [({},True),({'revision':'c'*40},False),({'prepareRun':17},False),({'manifest':'0'*64},False)]:
            def emit(run,name,dst,revision):
                self.assertEqual((run,name,revision),(16,'cloud-release-receipt-'+REV,REV))
                dst.mkdir();(dst/'receipt.json').write_text(json.dumps(receipt|extra))
            with patch.dict(os.environ,{'MANIFEST_SHA256':'9'*64}),patch.object(sys,'argv',['x','receipt','--revision',REV,'--run','16']),patch.object(g,'fence') as f,patch.object(g,'live_run') as live,patch.object(g,'artifact',side_effect=emit):
                if okay: g.main()
                else:
                    with self.assertRaises(ValueError): g.main()
                f.assert_called_once_with(REV,'.github/workflows/release-downloads.yml')
                live.assert_called_once_with(16,'release-prepare.yml',REV,'workflow_dispatch')
    def test_certificate_is_identical_to_historical_verifier(self):
        legacy=Path(__file__).with_name('build-android.ps1').read_text()
        self.assertIn(a.PUBLISHED, legacy)
    def test_protected_signer_cannot_be_selected_from_a_pr(self):
        with tempfile.TemporaryDirectory() as tmp,patch.dict(os.environ,{'KS_PASSWORD':'fixture','GITHUB_REF':'refs/pull/1/merge'}):
            key=Path(tmp)/'empty';key.touch()
            with self.assertRaisesRegex(ValueError,'production signing context'):a.sign('in','out','snapshot',str(key),False)
    def test_draft_and_distribution_do_not_share_the_key(self):
        d=(Path(__file__).parents[2]/'.github/workflows/release-prepare.yml').read_text()
        self.assertEqual(d.count("secrets.STUDEV_ANDROID_RELEASE_P12_B64"),1);self.assertEqual(d.count("secrets.STUDEV_ANDROID_RELEASE_PASSWORD"),1)
        self.assertIn("environment: studev-signing",d);self.assertNotIn('secrets: inherit',d)
        self.assertNotIn('P12_B64',d.split('  windows:\n',1)[1])
if __name__=='__main__': unittest.main()
