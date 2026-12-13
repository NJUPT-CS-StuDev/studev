import hashlib
import json
import subprocess
import sys
import tempfile
import runpy
import unittest
from pathlib import Path

run = runpy.run_path(str(Path(__file__).with_name('cold-receipt.py')))['derive']
ROOT = '/world/next/'
ASSETS = ROOT+'assets/'


class ColdReceipt(unittest.TestCase):
    def setUp(self):
        self.marks = {'instrumented': 1, 'first-render': 500, 'cold-key-down': 620,
                      'cold-first-motion': 654, 'cold-key-up': 760, 'cold-near-ready': 800}
        self.manifest = dict(cameras={'W1': {'position': [0, 0, 0]}}, context={'file': 'ground.json'},
                             chunks=[dict(file='blocks/near.json', bounds=[1, 1, 4, 4]),
                                     dict(file='blocks/far.json', bounds=[100, 0, 110, 10])],
                             models=[dict(file='books.glb', cameras=['W1'], bounds=[2, 2, 4, 4])])
        self.rows = []
        self.page = dict(schema='cold-first-motion/1', success=True, reason='complete', spawn='W1',
                         backend='webgpu', active='webgpu', finalView='walk', secure=True,
                         focused=True, visible='visible', errors=[], viewport='matched', timeOrigin=1e12, capturedMs=820,
                         geometry=dict(dpr=1.5, css=[480, 270], buffer=[720, 405]),
                         start=[0, 2, 0], expected=['blocks/near.json'], marks=self.marks,
                         input=dict(eye=[0, 2, 0], eventMs=619.5, trusted=True, code='KeyW'),
                         below=dict(eye=[.04, 2, 0], at=641), motion=dict(eye=[.08, 2, 0], at=654),
                         ready=dict(eye=[.5, 2, 0], at=800, blocks=dict(loaded=1, pending=0, failed=0)),
                         resources=[])
        for p, end, size in [(ROOT, 100, 500), (ASSETS+'manifest.json', 390, 10),
                             (ASSETS+'ground.json', 430, 200), (ASSETS+'books.glb', 499, 300),
                             (ASSETS+'blocks/near.json', 679, 20)]:
            self.page['resources'].append(dict(path=p, startMs=end-50, endMs=end, encoded=size, decoded=size*2))
            self.rows.append(dict(path=p, code=200, encoded=size, decoded=size*2))
        self.trace = dict(marks={k: dict(ts=5e8+v*1000, offset=v, pid=3) for k,v in self.marks.items()},
                          markCounts=dict.fromkeys(self.marks, 1),
                          displayed=[500509000, 500510000, 500520000],
                          frames=[dict(submit=500490000, present=500509000, state='STATE_PRESENTED_ALL'),
                                  dict(submit=500501000, present=500510000, state='STATE_PRESENTED_PARTIAL'),
                                  dict(submit=500501000, present=500515000, state='STATE_PRESENTED_ALL'),
                                  dict(submit=500507000, present=500520000, state='STATE_PRESENTED_ALL')])
        self.host = dict(trace={'dataLossOccurred': False}, navToCapturedSceneMs=0)

    def derive(self):
        return run(self.page, self.trace, self.host, self.manifest, self.rows, 'webgpu')

    def test_independent_cutoffs(self):
        out = self.derive()
        self.assertEqual(out['firstMatchedCompositorPresentationMs'], 520)
        self.assertEqual(out['pageKeyTo5cmMs'], 34)
        self.assertEqual(out['navigationToMotionIncludingOperatorMs'], 654)
        motion = out['completedBodies']['motion']
        self.assertEqual(motion['encodedCompleted'], 1010)
        self.assertEqual(motion['observedCrossingCutoff'], 1)
        self.assertEqual(out['completedBodies']['nearby']['encodedCompleted'], 1030)
        self.assertNotIn('firstMotionPresentedMs', out)

    def test_near_can_precede_input(self):
        self.marks['cold-near-ready'] = self.page['ready']['at'] = 600
        self.trace['marks']['cold-near-ready'].update(ts=500600000, offset=600)
        self.page['resources'][-1].update(startMs=530, endMs=590)
        self.assertEqual(self.derive()['nearbyAttachedMarkerMs'], 600)

    def test_trusted_w_required(self):
        self.page['input']['trusted'] = False
        with self.assertRaisesRegex(ValueError, 'trusted W'): self.derive()

    def test_key_must_not_predate_valid_render(self):
        self.page['input']['eventMs'] = 499
        with self.assertRaisesRegex(ValueError, 'trusted W'): self.derive()

    def test_pose_must_cross_on_first_sample(self):
        self.page['below']['eye'] = [.055, 2, 0]
        with self.assertRaisesRegex(ValueError, '5 cm'): self.derive()

    def test_y_does_not_count(self):
        self.page['motion']['eye'] = [.049, 3, 0]
        with self.assertRaisesRegex(ValueError, '5 cm'): self.derive()

    def test_empty_queue_without_attachment_is_not_ready(self):
        self.page['ready']['blocks']['loaded'] = 0
        with self.assertRaisesRegex(ValueError, 'not attached'): self.derive()

    def test_missing_required_asset_before_ready(self):
        self.page['resources'][-1]['endMs'] = 801
        with self.assertRaisesRegex(ValueError, 'not completed'): self.derive()

    def test_clock_offset(self):
        self.trace['marks']['cold-key-down']['offset'] += 10
        with self.assertRaisesRegex(ValueError, 'clock mismatch'): self.derive()

    def test_trace_units(self):
        self.trace['marks']['cold-key-down']['ts'] /= 1000
        with self.assertRaisesRegex(ValueError, 'clock mismatch'): self.derive()

    def test_ambiguous_mark(self):
        self.trace['markCounts']['cold-key-down'] = 2
        with self.assertRaisesRegex(ValueError, 'clock mismatch'): self.derive()

    def test_wrong_renderer(self):
        self.trace['marks']['cold-key-down']['pid'] = 9
        with self.assertRaisesRegex(ValueError, 'clock mismatch'): self.derive()

    def test_trace_loss(self):
        self.host['trace']['dataLossOccurred'] = True
        with self.assertRaisesRegex(ValueError, 'trace loss'): self.derive()

    def test_only_joined_presentations(self):
        self.trace['displayed'].pop()
        with self.assertRaisesRegex(ValueError, 'no compositor'): self.derive()

    def test_snapshot_must_cover_cutoffs(self):
        self.page['capturedMs'] = 790
        with self.assertRaisesRegex(ValueError, 'snapshot predates'): self.derive()

    def test_response_body_mismatch(self):
        self.rows[-1]['encoded'] += 1
        with self.assertRaisesRegex(ValueError, 'HTTP body mismatch'): self.derive()

    def test_inflight_path_not_counted(self):
        self.rows.append(dict(path=ASSETS+'other', code=200, encoded=1001, decoded=1200))
        self.assertEqual(self.derive()['httpRowsWithoutCompletedTiming'], [ASSETS+'other'])

    def test_cli_replays_raw_and_refuses_edited_summary(self):
        here = Path(__file__).resolve().parent
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            prefix = root/'W1-webgpu'

            def write(path, doc):
                path.write_text(json.dumps(doc)+'\n', encoding='utf8')

            write(root/'manifest.json', self.manifest)
            write(root/'versions.json', dict(probe='cold-motion', viewport='matched', requestedClient=[960, 760],
                   manifest=hashlib.sha256((root/'manifest.json').read_bytes()).hexdigest()))
            write(root/'W1-webgpu.json', self.page)
            write(root/'W1-webgpu-host.json', dict(self.host, clientPixels=[960, 760]))
            (root/'server.jsonl').write_text(''.join(json.dumps(dict(x, run='W1-webgpu'))+'\n' for x in self.rows))
            batch = [dict(name='scene:'+k, cat='blink.user_timing', pid=3, ts=x['ts'],
                          args={'data':{'startTime':x['offset']}}) for k,x in self.trace['marks'].items()]
            batch += [dict(name='Display::FrameDisplayed', cat='benchmark', pid=6, ts=t)
                      for t in self.trace['displayed']]
            for j,r in enumerate(self.trace['frames']):
                for name,phase,ts,args in (
                    ('PipelineReporter','b',r['submit']-1,dict(frame_reporter={'state':r['state']})),
                    ('SubmitCompositorFrameToPresentationCompositorFrame','b',r['submit'],{}),
                    ('SwapEndToPresentationCompositorFrame','e',r['present'],{}),
                    ('PipelineReporter','e',r['present']+1,{}),
                ):
                    batch.append(dict(name=name, ph=phase, ts=ts, args=args, cat='benchmark', pid=3, id=j))
            src = root/'raw.trace'
            write(src, dict(value=batch))
            subprocess.run(['node', str(here/'trace-archive.cjs'), 'pack', str(src), str(prefix)], check=True)
            src.unlink()
            cmd = [sys.executable, str(here/'cold-receipt.py'), str(root), 'webgpu']
            result = subprocess.run(cmd, capture_output=True, check=True)
            self.assertEqual(json.loads(result.stdout)['firstMatchedCompositorPresentationMs'], 520)
            summary = root/'W1-webgpu-presentation.json'
            altered = json.loads(summary.read_text())
            altered['displayed'] = []
            write(summary, altered)
            result = subprocess.run(cmd, capture_output=True)
            self.assertEqual(result.returncode, 2)
            self.assertIn(b'not match rebuilt raw trace', result.stderr)


if __name__ == '__main__':
    unittest.main()
