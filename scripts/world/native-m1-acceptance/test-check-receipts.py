import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest

ROOT=Path(__file__).parent
spec=importlib.util.spec_from_file_location('review',ROOT/'check-receipts.py')
review=importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)

LEGACY=ROOT.parent/'native-world-next-evidence'
ANDROID=ROOT.parent/'native-world-next-android'
DIGEST='a'*64
NS=review.NS
# Dummy lock and arithmetic fixture only: no device ID, trace or qualified run.
LOCK=dict(webSha='b'*40,manifestSha256='c'*64,sceneArchiveSha256='d'*64,routeSha256='e'*64)


def case(platform):
    return dict(id=platform,platform=platform,requested='auto',
                actual='webgpu' if platform=='windows' else 'webgl2',
                deviceKey=platform+'-fixture', buffer=[1280,720], viewportCss=[1280,720],
                delivery='release_https')


def dummy(c):
    p=c['platform']
    return dict(caseId=p,hostKind='physical_device',evidenceKind='m1_native_device',
                lock=LOCK.copy(),platform=p,deviceClass=review.DEVICE_CLASS[p],deviceKey=c['deviceKey'],
                osBuild='test',providerVersion='test',deviceReceiptSha256=DIGEST,
                requested=c['requested'],actual=c['actual'],buffer=c['buffer'].copy(),
                viewportCss=c['viewportCss'].copy(),delivery=c['delivery'],coldCache=True,
                display=dict(source=review.FRAME_SOURCE[p],traceLoss='none',coverage='complete',
                             visibleWorld=True,traceSha256=DIGEST,witness='test anchor'),
                startup=dict(navigationNs=0,firstWorldPresentNs=NS,firstInputNs=NS+1,
                             firstMoveNs=NS+2,firstMoveMillimeters=50,
                             nearbyReadyNs=2*NS,downloadCutoffNs=3*NS),
                network=dict(basis='reconciled_encoded_body',ledgerSha256=DIGEST,atFirstPresentBytes=1000,
                             atFirstMoveBytes=1001,atNearbyReadyBytes=1002,firstDownloadBytes=1003),
                walk=dict(routeVerified=True,evidenceSha256=DIGEST,startNs=5*NS,endNs=65*NS,
                          presentNs=[5*NS+i*NS//30 for i in range(60*30+1)]))


class Acceptance(unittest.TestCase):
    def setUp(self):
        self.w,self.a=case('windows'),case('android')
        self.plan=dict(schema=1,scope='m1_native',lock=LOCK,cases=[self.w,self.a])

    def inspect(self,c,s):
        return review.examine(self.plan,c,s)

    def test_real_older_windows_receipt_not_m1(self):
        v=json.loads((LEGACY/'windows/versions.json').read_text(encoding='utf-8-sig'))
        self.assertTrue(json.loads((LEGACY/'windows/summary.json').read_text())['cells']['W1-webgpu']['firstPresentationMs']<5000)
        s=dummy(self.w)
        s['lock']=dict(webSha=v['web'],manifestSha256=v['manifest'],sceneArchiveSha256=v['archive'])
        out=self.inspect(self.w,s)
        self.assertEqual(out['status'],'unverified')
        self.assertIn('build_pack_or_route_lock_mismatch',out['reasons'])

    def test_real_android_compatibility_receipt_not_phone(self):
        v=json.loads((LEGACY/'android/host/W1-auto.json').read_text())
        self.assertTrue(v['loaded'] and v['emulator'])
        s=dummy(self.a)
        s.update(hostKind='emulator',providerVersion=v['providerVersion'],actual=v['backend'])
        self.assertIn('not_physical_device',self.inspect(self.a,s)['reasons'])

    def test_real_synthetic_calibration_receipt_not_device(self):
        v=json.loads((ANDROID/'fixtures/attribution-host.synthetic.json').read_text())
        self.assertTrue(v['usable'])
        s=dummy(self.a)
        s.update(evidenceKind='attribution_calibration_only',hostKind='synthetic')
        self.assertIn('wrong_evidence_scope',self.inspect(self.a,s)['reasons'])

    def test_same_manifest_and_different_route_or_host_buffer_rejected(self):
        s=dummy(self.a)
        s['lock']['routeSha256']='0'*64
        s['buffer']=[1279,720]
        r=self.inspect(self.a,s)
        self.assertIn('build_pack_or_route_lock_mismatch',r['reasons'])
        self.assertIn('viewport_or_buffer_mismatch',r['reasons'])

    def test_backend_fallback_cannot_fill_forced_gpu_lock(self):
        self.a.update(requested='webgpu',actual='webgpu')
        s=dummy(self.a)
        s['actual']='webgl2'
        self.assertIn('backend_mismatch_or_fallback',self.inspect(self.a,s)['reasons'])

    def test_cadence_uses_actual_windows_not_average(self):
        s=dummy(self.a)
        s['walk']['presentNs']=[5*NS+i*NS//60 for i in range(3601)
                                if not 1200<i<=1800]
        r=self.inspect(self.a,s)
        self.assertEqual(r['status'],'out_of_bounds')
        self.assertEqual(r['metrics']['worst10sFps'],0)
        self.assertGreater(r['metrics']['presents']/60,30)

    def test_threshold_edges_included(self):
        a=self.inspect(self.a,dummy(self.a))
        self.assertEqual(a['metrics']['worst10sFps'],30)
        self.assertEqual(a['status'],'within_bounds')
        s=dummy(self.w)
        s['startup'].update(firstWorldPresentNs=5*NS,firstInputNs=5*NS+1,firstMoveNs=5*NS+2,
                            nearbyReadyNs=5*NS+3,downloadCutoffNs=5*NS+4)
        s['network']['firstDownloadBytes']=30_000_000
        self.assertEqual(self.inspect(self.w,s)['status'],'within_bounds')
        s['startup']['firstWorldPresentNs']+=1
        s['startup']['firstInputNs']+=1
        self.assertIn('desktop_first_frame_over_5s',self.inspect(self.w,s)['reasons'])
        s['network']['firstDownloadBytes']+=1
        self.assertIn('first_download_over_30mb',self.inspect(self.w,s)['reasons'])

    def test_response_ledger_cannot_run_backwards_in_time(self):
        s=dummy(self.w)
        s['network']['atFirstMoveBytes']=10
        self.assertIn('cold_transfer_not_reconciled',self.inspect(self.w,s)['reasons'])

    def test_browser_callbacks_shell_refresh_and_trace_loss_rejected(self):
        for bad in ('raf','renderer_submit','surfaceflinger_shell_only'):
            s=dummy(self.a)
            s['display']['source']=bad
            self.assertIn('world_presentation_not_attributed',self.inspect(self.a,s)['reasons'])
        s=dummy(self.a)
        s['display']['traceLoss']='unknown'
        self.assertIn('world_presentation_not_attributed',self.inspect(self.a,s)['reasons'])

    def test_loopback_never_fills_release_delivery(self):
        self.w['delivery']='loopback_fixture'
        self.assertEqual(self.inspect(self.w,dummy(self.w))['status'],'diagnostic_only')

    def test_equivalent_staging_needs_its_own_receipt(self):
        self.w['delivery']='release_equivalent_https'
        self.assertIn('delivery_or_cache_mismatch',self.inspect(self.w,dummy(self.w))['reasons'])

    def test_synthetic_suite_cannot_promote_to_release_decision(self):
        items=[]
        for c in self.plan['cases']:
            for i in range(3):
                s=dummy(c)
                s['captureId']=f"{c['id']}-{i}"
                s['display']['traceSha256']=hashlib.sha256(s['captureId'].encode()).hexdigest()
                items.append(s)
        r=review.check(self.plan,dict(schema=1,runs=items))
        self.assertEqual(r['releaseDecision'],'not_assessed')
        self.assertTrue(all(c['status']=='ready_for_human_review' for c in r['cases'].values()))
        items[-1]['display']['traceSha256']=items[-2]['display']['traceSha256']
        a=review.check(self.plan,dict(schema=1,runs=items))['cases']['android']
        self.assertEqual(a['status'],'incomplete')
        self.assertIn('missing_or_reused_capture',a['runs'][-1]['reasons'])

    def test_missing_device_case_cannot_pass(self):
        plan=copy.deepcopy(self.plan)
        plan['cases'].pop()
        with self.assertRaisesRegex(ValueError,'each client'):
            review.validate_plan(plan)


if __name__=='__main__':
    unittest.main()
