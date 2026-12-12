import csv
import importlib.util
import io
from pathlib import Path
import sqlite3
import unittest

ROOT = Path(__file__).parent
spec = importlib.util.spec_from_file_location('exporter', ROOT/'export-frametimeline.py')
exporter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(exporter)


class DiagnosticsTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE process(upid INTEGER, name TEXT);
            INSERT INTO process VALUES(1,'/system/bin/surfaceflinger'),(2,'test.viewer');
            CREATE TABLE actual_frame_timeline_slice(
              id INTEGER, ts INTEGER, dur INTEGER, upid INTEGER, surface_frame_token INTEGER,
              display_frame_token INTEGER, layer_name TEXT, present_type TEXT, jank_type TEXT);
            CREATE TABLE stats(name TEXT,idx INTEGER,severity TEXT,source TEXT,value INTEGER);
            INSERT INTO actual_frame_timeline_slice VALUES
              (1,100,9,1,NULL,101,NULL,'On-time Present','None'),
              (2,150,7,1,0,102,NULL,'Late Present','None'),
              (3,92,7,2,15,101,'viewer','On-time Present','None'),
              (4,120,9,2,16,101,'viewer','On-time Present','None'),
              (5,148,2,2,17,102,'viewer','Dropped Frame','Dropped Frame'),
              (6,150,2,2,18,103,'viewer','Early Present','None'),
              (7,149,2,2,19,102,'viewer','Unknown Present','unknown'),
              (8,150,-1,2,20,102,'viewer','On-time Present','unknown');
        """)

    def query(self, filename):
        cur = self.db.execute((ROOT/filename).read_text())
        file = io.StringIO()
        writer = csv.writer(file)
        writer.writerow([r[0] for r in cur.description])
        writer.writerows(cur)
        return file.getvalue()

    def report(self):
        return exporter.summarize(self.query('frametimeline-diagnostics.sql'),
                                  self.query('frametimeline-loss.sql'))

    def test_actual_surface_end_is_not_the_display_time(self):
        rows = {int(r['slice_id']): r for r in exporter.read_csv(self.query('frametimeline-diagnostics.sql'))}
        self.assertEqual(rows[3]['joined_display_present_ns'], '109')
        self.assertEqual(rows[1]['sf_present_candidate_ns'], '109')
        self.assertEqual(rows[2]['row_kind'], 'sf_display')  # also legacy zero sentinel
        self.assertEqual(rows[4]['disposition'], 'no_positive_join')  # display before surface start
        self.assertEqual(rows[5]['disposition'], 'explicit_drop')
        self.assertEqual(rows[5]['joined_display_present_ns'], '')
        self.assertEqual(rows[6]['disposition'], 'no_positive_join')
        self.assertEqual(rows[7]['disposition'], 'unproven_presentation')
        self.assertEqual(rows[8]['disposition'], 'incomplete_slice')

    def test_ambiguous_surfaceflinger_token_not_joined(self):
        self.db.execute("INSERT INTO actual_frame_timeline_slice VALUES "
                        "(9,100,8,1,NULL,101,NULL,'On-time Present','None')")
        out = self.report()
        self.assertEqual(out['positiveJoinCandidates'], 0)
        self.assertIn('ambiguous_display_token',out['dispositions'])

    def test_missing_loss_counters_do_not_assume_clean(self):
        out = self.report()
        self.assertEqual(out['loss']['status'],'counters_missing')
        self.assertEqual(out['worldAttribution'],'unverified')
        self.assertNotIn('fps',out)

    def test_any_nonzero_data_loss_indicates_loss(self):
        self.db.execute("INSERT INTO stats VALUES ('traced_buf_chunks_overwritten',0,'info','trace',1)")
        out = self.report()
        self.assertEqual(out['loss']['status'],'indicated')
        self.assertEqual(out['loss']['nonzero'][0]['value'],1)


if __name__ == '__main__':
    unittest.main()
