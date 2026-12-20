import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('release_coordinator',Path(__file__).with_name('cloud-coordinator.py'))
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)
g=r.g
REV='a'*40
RUN=51
WID=9
VERSION='6.1.7'


def product(version='6.1.6',code=126):
    return {'repository':g.REPO,'version':version,'android':{'versionCode':code,'applicationId':'cn.studev'},
            'windows':{'packageId':'StuDev'}}


def env(**kwargs):
    return {'GITHUB_SHA':REV, 'GITHUB_REPOSITORY':g.REPO, 'GITHUB_REF':'refs/heads/main',
            'GITHUB_WORKFLOW_REF':g.REPO+'/'+r.WORKFLOW+'@refs/heads/main','GITHUB_EVENT_NAME':'push'} | kwargs


def row(**kwargs):
    return {'id':RUN,'workflow_id':WID,'path':'.github/workflows/'+r.PREPARE,'head_branch':'main','head_sha':REV,
            'event':'workflow_dispatch','repository':{'full_name':g.REPO},'head_repository':{'full_name':g.REPO},
            'status':'completed','conclusion':'success'} | kwargs


class Coordinator(unittest.TestCase):
    def test_only_stable_product_transition(self):
        self.assertFalse(g.release_transition(product(),product()))
        self.assertTrue(g.release_transition(product(),product(VERSION,127)))
        for bad in [product('6.1.5',127), product(VERSION,126), product('6.1.6',127), product('6.1.8-rc.1',127), product('6.1.8',True)]:
            with self.subTest(bad=bad),self.assertRaises(ValueError):
                g.release_transition(product(),bad)
        bad=product(VERSION,127)
        bad['android']['applicationId']='other.app'
        with self.assertRaises(ValueError):
            g.release_transition(product(),bad)

    def test_no_pr_branch_fork_or_wrong_retry(self):
        self.assertEqual(r.current_context(env(),REV),REV)
        self.assertEqual(r.current_context(env(GITHUB_EVENT_NAME='workflow_dispatch',RETRY_REVISION=REV),REV),REV)
        for bad in [env(GITHUB_EVENT_NAME='pull_request'),env(GITHUB_REF='refs/heads/development'),
                    env(GITHUB_REPOSITORY='another/org'),env(GITHUB_WORKFLOW_REF='other'),env(GITHUB_EVENT_NAME='workflow_dispatch', RETRY_REVISION='b'*40)]:
            with self.subTest(bad=bad),self.assertRaises(ValueError):
                r.current_context(bad,REV)

    def test_main_advances_before_dispatch_no_write(self):
        p=r.Pipeline(REV)
        with patch.object(p,'choose',return_value=None),patch.object(g,'api',return_value={'object':{'sha':'c'*40}}),patch.object(r,'dispatch') as d:
            with self.assertRaisesRegex(ValueError,'main moved'):
                p.start(r.PREPARE,{'revision':REV})
            d.assert_not_called()

    def test_existing_active_run_is_reused(self):
        p=r.Pipeline(REV)
        with patch.object(p,'history',return_value=[row(status='in_progress',conclusion=None)]),patch.object(r,'dispatch') as d:
            self.assertEqual(p.start(r.PREPARE,{'revision':REV}),RUN)
            d.assert_not_called()

    def test_wait_rejects_mismatched_run_immediately(self):
        p=r.Pipeline(REV)
        for bad in [row(path='.github/workflows/ci.yml'),row(head_sha='b'*40),row(head_repository={'full_name':'fork/studev'}),row(event='push')]:
            with patch.object(p,'workflow_id',return_value=WID),patch.object(r,'head'),patch.object(g,'api',return_value=bad):
                with self.assertRaisesRegex(ValueError,'wrong dispatched commit'):
                    p.wait(r.PREPARE,RUN)

    def test_finished_distribution_same_commit_does_not_repeat(self):
        p=r.Pipeline(REV)
        with patch.object(g,'api',side_effect=[{'tag_name':'v'+VERSION},{'sha':REV}]),patch.object(p,'choose',return_value=RUN),patch.object(p,'wait') as wait,patch.object(r,'dispatch') as d:
            p.execute(product(VERSION,127))
            wait.assert_called_once_with(r.DISTRIBUTE,RUN)
            d.assert_not_called()

    def test_no_old_public_receipt_no_automatic_recovery(self):
        p=r.Pipeline(REV)
        with patch.object(g,'api',side_effect=[{'tag_name':'v'+VERSION},{'sha':REV}]),patch.object(p,'choose',return_value=None),patch.object(r,'dispatch') as d:
            with self.assertRaisesRegex(ValueError,'no surviving authenticated preparation receipt'):
                p.execute(product(VERSION,127))
            d.assert_not_called()

    def test_staged_receipt_passed_before_distribute(self):
        p=r.Pipeline(REV)
        with patch.object(g,'api',return_value={'tag_name':'v6.1.6'}),patch.object(p,'choose',side_effect=[None,RUN]),patch.object(p,'wait') as wait,patch.object(p,'receipts',return_value='9'*64) as receipt,patch.object(r,'head'),patch.object(g,'env_guard'),patch.object(p,'start',return_value=72) as start:
            p.execute(product(VERSION,127))
            receipt.assert_called_once_with(RUN,'cloud-release-receipt-'+REV)
            start.assert_called_once_with(r.DISTRIBUTE,{'revision':REV,'prepare_run':str(RUN),'manifest_sha256':'9'*64})
            self.assertEqual([c.args[:2] for c in wait.call_args_list],[(r.PREPARE,RUN),(r.DISTRIBUTE,72)])

    def test_both_native_inputs_before_prepare_and_use_ci_push_run(self):
        p=r.Pipeline(REV)
        with patch.object(g,'api',return_value={'tag_name':'v6.1.6'}),patch.object(p,'choose',side_effect=[None,None]),patch.object(p,'start',side_effect=[43,44,45,46]) as start,patch.object(p,'ci',return_value=47),patch.object(p,'wait'),patch.object(p,'receipts',return_value='9'*64),patch.object(r,'head'),patch.object(g,'env_guard'):
            p.execute(product(VERSION,127))
            self.assertEqual([c.args[0] for c in start.call_args_list],[r.ANDROID,r.WINDOWS,r.PREPARE,r.DISTRIBUTE])
            self.assertEqual(start.call_args_list[2].args[1],{'revision':REV,'android_run':'43','windows_run':'44','ci_run':'47'})

if __name__=='__main__':
    unittest.main()
