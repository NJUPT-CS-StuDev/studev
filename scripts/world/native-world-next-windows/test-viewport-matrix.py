import copy
import hashlib
import importlib.util
import io
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('matrix', Path(__file__).with_name('viewport-matrix.py'))
matrix = importlib.util.module_from_spec(spec)
spec.loader.exec_module(matrix)
MANIFEST_BYTES = b'{"fixture":true}'
CODE = 'W1-webgl2'


class MatrixTest(unittest.TestCase):
    def build(self, path, head, asset=b'same', extra=None):
        files = {
            matrix.PAGE: b'<section data-world-next></section>' +
                         (b'<script>/*data-world-next-fill*/</script>' if head else b''),
            matrix.SCENE+'manifest.json': MANIFEST_BYTES,
            matrix.SCENE+'context.json': asset,
        }
        if extra:
            files[extra]=b'not safe'
        with tarfile.open(path, 'w:gz') as tf:
            for name, body in files.items():
                entry=tarfile.TarInfo('./'+name)
                entry.size=len(body)
                tf.addfile(entry,io.BytesIO(body))

    def setUp(self):
        folder=tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.base=Path(folder.name)/'base.tgz'
        self.head=Path(folder.name)/'head.tgz'
        self.build(self.base,False)
        self.build(self.head,True)
        lock=patch.object(matrix,'MANIFEST',hashlib.sha256(MANIFEST_BYTES).hexdigest())
        lock.start()
        self.addCleanup(lock.stop)

    def make_plan(self):
        return matrix.plan(self.base,self.head,[CODE],960,760,2)

    def fake_runs(self, plan):
        # Synthetic units to test joining/filtering only. Never device evidence.
        runs={}
        for run in plan['runs']:
            head=run['layout']=='head'
            natural=run['mode']=='natural'
            css=([960,760] if head else [918,471]) if natural else [480,270]
            delta=10 if head else 0
            runs[run['id']]={CODE:dict(
                geometry=dict(css=css,viewport=[960,760],dpr=1,left=0,top=0),
                canvas=css.copy(),native=dict(runtime='unchanged'),
                firstPresentationMs=150+delta,bytes=dict(atFirstPresentation=1000-delta),
                stationary=dict(p95Ms=16+delta),walk=dict(p95Ms=17+delta))}
        return runs

    def test_counterbalances_and_pairs_by_mode(self):
        plan=self.make_plan()
        self.assertEqual(len(plan['runs']),16)
        self.assertEqual([r['layout'] for r in plan['runs'][:8]], ['base','head','head','base','head','base','base','head'])
        self.assertEqual([r['layout'] for r in plan['runs'][8:12]], ['base','head','head','base'])
        result=matrix.summarize(plan,self.fake_runs(plan))['cases'][CODE]
        self.assertEqual(result['natural']['baseBuffer'],(918,471))
        self.assertEqual(result['natural']['headBuffer'],(960,760))
        self.assertEqual(result['matched']['headBuffer'],(480,270))
        self.assertEqual(result['natural']['medianDelta']['firstPresentationMs'],10)
        self.assertEqual(len(result['matched']['pairDeltas']),4)

    def test_changed_asset_rejected(self):
        self.build(self.head,True,b'not the same')
        with self.assertRaisesRegex(ValueError,'assets differ'):
            self.make_plan()

    def test_wrong_layout_rejected(self):
        self.build(self.head,False)
        with self.assertRaisesRegex(ValueError,'wrong layout'):
            self.make_plan()

    def test_unsafe_archive_rejected(self):
        self.build(self.head,True,extra='../not-in-site')
        with self.assertRaisesRegex(ValueError,'Unsafe archive path'):
            self.make_plan()

    def test_invalid_samples_not_dropped(self):
        plan=self.make_plan()
        runs=self.fake_runs(plan)
        runs.pop(next(iter(runs)))
        with self.assertRaisesRegex(ValueError,'Missing or unexpected'):
            matrix.summarize(plan,runs)

    def test_changed_native_environment_rejected(self):
        plan=self.make_plan()
        runs=self.fake_runs(plan)
        next(iter(runs.values()))[CODE]['native']['runtime']='changed'
        with self.assertRaisesRegex(ValueError,'host/viewport changed'):
            matrix.summarize(plan,runs)

    def test_unequal_matched_buffer_rejected(self):
        plan=self.make_plan()
        runs=self.fake_runs(plan)
        for r in plan['runs']:
            if r['mode']=='matched' and r['layout']=='head':
                runs[r['id']][CODE]['canvas'][0]=479
        with self.assertRaisesRegex(ValueError,'unequal matched'):
            matrix.summarize(plan,runs)

    def test_clipped_canvas_rejected(self):
        plan=self.make_plan()
        runs=copy.deepcopy(self.fake_runs(plan))
        for r in plan['runs']:
            if r['mode']=='natural' and r['layout']=='head':
                runs[r['id']][CODE]['geometry']['top']=50
        with self.assertRaisesRegex(ValueError,'does not fill'):
            matrix.summarize(plan,runs)


if __name__=='__main__':
    unittest.main()
