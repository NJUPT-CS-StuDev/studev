import importlib.util
from pathlib import Path
import unittest

spec=importlib.util.spec_from_file_location('phases',Path(__file__).with_name('check-attribution-phases.py'))
phases=importlib.util.module_from_spec(spec)
spec.loader.exec_module(phases)


class PhaseCheck(unittest.TestCase):
    def setUp(self):
        self.rows=[dict(phase='wvattr.world',slice_id='1',start_ns='100',duration_ns='30',
                        host_upid='42',host_process='dev.studev.worldnext.smoke'),
                   dict(phase='wvattr.shell',slice_id='2',start_ns='180',duration_ns='20',
                        host_upid='42',host_process='dev.studev.worldnext.smoke')]
        self.receipt=dict(usable=True,worldMoved=True,focusLost=False,worldHiddenForShell=True)

    def test_positive_window_does_not_certify_attribution(self):
        result=phases.check(self.rows,self.receipt)
        self.assertEqual(result['phases'][0]['endNs'],130)
        self.assertEqual(result['worldAttribution'],'unverified')
        self.assertNotIn('fps',result)

    def test_missing_or_repeated_marker_rejected(self):
        for rows in [[],self.rows[:1],self.rows+[self.rows[1]],self.rows[::-1]]:
            with self.assertRaisesRegex(ValueError,'ordered'):
                phases.check(rows,self.receipt)

    def test_incomplete_slice_rejected(self):
        self.rows[1]['duration_ns']='-1'
        with self.assertRaisesRegex(ValueError,'Unclosed'):
            phases.check(self.rows,self.receipt)

    def test_overlapping_transition_rejected(self):
        self.rows[1]['start_ns']='109'
        with self.assertRaisesRegex(ValueError,'overlap'):
            phases.check(self.rows,self.receipt)

    def test_process_restart_rejected(self):
        self.rows[1]['host_upid']='43'
        with self.assertRaisesRegex(ValueError,'instance'):
            phases.check(self.rows,self.receipt)

    def test_bad_host_evidence_rejected(self):
        for key,invalid in [('usable',None),('worldMoved',False),
                            ('focusLost',True),('worldHiddenForShell',False)]:
            with self.assertRaisesRegex(ValueError,'Unusable'):
                phases.check(self.rows,dict(self.receipt,**{key:invalid}))


if __name__=='__main__':
    unittest.main()
