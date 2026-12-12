import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).parent
SOURCE = ROOT/'presented-frames.py'
FIXTURE = ROOT/'fixtures'/'feedback-with-shell-repeat.json'
spec = importlib.util.spec_from_file_location('presented', SOURCE)
presented = importlib.util.module_from_spec(spec)
spec.loader.exec_module(presented)


class AttributionTest(unittest.TestCase):
    def setUp(self):
        self.e = json.loads(FIXTURE.read_text())

    def score(self):
        return presented.score(self.e)

    def check_unverified(self, reason):
        report = self.score()
        self.assertEqual(report['status'], 'unverified')
        self.assertIn(reason, report['reasons'])
        self.assertIsNone(report['metrics'])

    def test_feedback_and_shell_do_not_shorten_gap(self):
        report = self.score()
        self.assertEqual(report['status'], 'fixture_pass')
        self.assertEqual([f['displayToken'] for f in report['confirmed']], ['d1', 'd4'])
        self.assertEqual(report['intervalsNs'], [50000000])
        self.assertEqual(report['metrics']['presentToPresentHz'], 20)
        self.assertEqual(report['counts']['feedbackOnlyFrames'], 1)
        self.assertEqual(report['counts']['explicitDroppedFrames'], 0)
        self.assertEqual(report['counts']['duplicateJoinRows'], 1)
        self.assertEqual(report['counts']['recompositedContentRows'], 1)

    def test_explicit_drop_preserves_gap(self):
        self.e['surface'][2].update(state='dropped',source='sf-explicit-drop')
        out = self.score()
        self.assertEqual(out['intervalsNs'], [50000000])
        self.assertEqual(out['counts']['explicitDroppedFrames'], 1)
        self.assertEqual(out['counts']['feedbackOnlyFrames'], 0)

    def test_qualified_feedback_is_still_not_a_sf_drop(self):
        self.e['surface'][2].update(state='dropped',source='chromium')
        self.check_unverified('drop_evidence_unverified')

    def test_trace_loss_suppresses_timing(self):
        self.e['capture']['loss'] = 'detected'
        self.check_unverified('trace_loss')

    def test_unknown_writer_loss_is_not_clean(self):
        self.e['capture']['loss'] = 'unknown'
        self.check_unverified('trace_loss_unverified')

    def test_incomplete_coverage_suppresses_timing(self):
        self.e['capture']['coverage'] = 'partial'
        self.check_unverified('coverage_unverified')

    def test_shell_only_lock_rejected(self):
        self.e['content']['role'] = 'shell'
        self.check_unverified('content_attribution_unverified')

    def test_lifecycle_witness_cannot_be_reused_for_shell_control(self):
        c = self.e['content']
        c['worldChangeWitness'] = c['shellControlWitness']
        self.check_unverified('content_attribution_unverified')

    def test_same_layer_id_new_generation_not_assumed_same(self):
        self.e['surface'][-1]['generation'] = '2'
        self.check_unverified('content_identity_changed')

    def test_missing_actual_display_invalidates_claimed_join(self):
        self.e['displays'][-1]['source'] = 'chromium'
        self.check_unverified('display_join_unverified')

    def test_explicit_chain_can_handle_embedded_compositor(self):
        self.e['surface'][-1]['source'] = 'sf-webview-chain'
        self.assertEqual(self.score()['intervalsNs'], [50000000])

    def test_conflicting_duplicate_is_not_deduplicated(self):
        self.e['surface'][-1]['frameId'] = 'c-conflict'
        self.check_unverified('contradictory_content_join')

    def test_conflicting_display_timestamps_rejected(self):
        row = copy.deepcopy(self.e['displays'][-1])
        row['timeNs'] += 1
        self.e['displays'].append(row)
        self.check_unverified('contradictory_display_token')

    def test_other_display_does_not_fill_missing_token(self):
        self.e['displays'][-1]['id'] = 'virtual'
        self.check_unverified('display_join_unverified')

    def test_initial_held_frame_does_not_count_in_window(self):
        self.e['window']['startNs'] = 1
        self.check_unverified('insufficient_confirmed_updates')
        self.assertEqual(self.score()['counts']['confirmedUpdates'], 1)

    def test_window_end_exclusive(self):
        self.e['window']['endNs'] = 50000000
        self.check_unverified('insufficient_confirmed_updates')

    def test_presentation_and_explicit_drop_cannot_both_be_true(self):
        self.e['surface'][2].update(frameId='c', state='dropped', source='sf-explicit-drop')
        self.check_unverified('dropped_and_presented')

    def test_sparse_and_out_of_order_rows_keep_correct_p95(self):
        more = copy.deepcopy(self.e['surface'][0])
        more.update(frameId='early', displayToken='early', timeNs=10000000)
        self.e['surface'].append(more)
        self.e['displays'].append(dict(id='built-in',token='early',timeNs=10000000,source='sf-actual-display'))
        self.e['displays'].reverse()
        self.e['surface'].reverse()
        report = self.score()
        self.assertEqual(report['intervalsNs'], [10000000,40000000])
        self.assertEqual(report['metrics']['intervalMedianNs'], 25000000)
        self.assertEqual(report['metrics']['intervalP95Ns'], 40000000)
        self.assertEqual(report['metrics']['intervalWorstNs'], 40000000)

    def test_device_scope_with_lead_in_uses_same_scoring_rules(self):
        # Exercise device-mode schema with test-only rows; no device claim.
        self.e['scope'] = 'device'
        self.e['capture'].update(traceSha256='test-only', webViewProvider='test-only',
                                 extractor='test-only')
        for row in self.e['displays']+self.e['surface']:
            row['timeNs'] += 100
        self.e['window'].update(startNs=100, endNs=50000101)
        lead = dict(self.e['surface'][0], frameId='lead', displayToken='lead', timeNs=0)
        self.e['surface'].append(lead)
        self.e['displays'].append(dict(id='built-in', token='lead', timeNs=0, source='sf-actual-display'))
        report = presented.score(self.e,trace_sha256='test-only')
        self.assertEqual(report['status'], 'attributed')
        self.assertEqual([point['frameId'] for point in report['confirmed']], ['a','c'])
        self.assertEqual(report['intervalsNs'], [50000000])

    def test_report_cli_and_raw_trace_lock(self):
        fixture = subprocess.run([sys.executable, SOURCE, FIXTURE], capture_output=True, check=True)
        self.assertEqual(json.loads(fixture.stdout)['status'], 'fixture_pass')
        with tempfile.TemporaryDirectory() as tmp:
            evidence, raw = Path(tmp)/'device.json', Path(tmp)/'trace'
            # Test boundary only: fake bytes never appear as a device receipt.
            raw.write_bytes(b'test-only trace bytes')
            self.e['scope'] = 'device'
            self.e['capture'].update(traceSha256=hashlib.sha256(raw.read_bytes()).hexdigest(),
                                     webViewProvider='test-only provider',extractor='test-only extractor')
            evidence.write_text(json.dumps(self.e))
            args = [sys.executable, SOURCE, evidence]
            locked = subprocess.run([*args, '--trace', raw],capture_output=True)
            self.assertEqual(locked.returncode, 2)
            self.assertIn('content_lead_in_unverified',json.loads(locked.stdout)['reasons'])
            raw.write_bytes(b'not the pinned bytes')
            unlocked = subprocess.run([*args, '--trace', raw],capture_output=True)
            self.assertIn(b'raw trace hash not verified',unlocked.stderr)
            self.assertEqual(unlocked.returncode, 2)


if __name__ == '__main__':
    unittest.main()
