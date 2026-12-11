import io
import json
import subprocess
import tempfile
import unittest
import zipfile
from pathlib import Path
from types import SimpleNamespace

from PIL import Image, PngImagePlugin

from batch import frame_checks, presentation_policy, pinned, private_dir, private_sources
from hashlib import sha256

def digest(data): return sha256(data).hexdigest()
from playback import assess


class PairTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name); self.frame=self.root/'source'; self.frame.mkdir()
        info=PngImagePlugin.PngInfo(); info.add_text('label','DO NOT DISCLOSE')
        for side,color in [('game','red'),('reference','blue')]:
            Image.new('RGB',(24,16),color).save(self.frame/(side+'.png'),pnginfo=info)
        (self.frame/'capture.json').write_bytes(b'{"label":"DO NOT DISCLOSE"}')
        h={k:digest((self.frame/n).read_bytes())for k,n in [('game','game.png'),('reference','reference.png'),('capture','capture.json')]}
        self.frames=[('hidden-title',self.frame,h)]; self.policy=presentation_policy('new')
        self.model='test-astra-stub'; self.name='unit-test-only'
    def test_pinned_release_guards_and_privacy(self):
        with self.assertRaises(ValueError):pinned(self.tmp.name,'main')
        subprocess.run(['git','init','-q',self.root/'repo'],check=True)
        with self.assertRaises(ValueError):private_dir(self.root/'repo'/'secret')
        (self.root/'scratch').mkdir()
        self.assertEqual(private_sources(self.root/'absent',self.root/'scratch','s',{}),'private-reference-faces-missing')
    def test_resume_checks_world_and_overlay(self):
        cfg={'scene':'id'}; faces={'f':'a'}; pins={k:k for k in ('world','wasm','launcher')}
        data={'camera':cfg,'pack_sha256':'world','engine_wasm_sha256':'wasm','launcher_sha256':'launcher',
              'ground_control_sha256':'s','faces_sha256':faces,'camera_overlay_sha256':digest(b'overlay'),
              'game_sha256':'g','reference_sha256':'r','calibration_sha256':'c'}
        prod=SimpleNamespace(load_frame=lambda _:data,probe_pack=lambda _:b'overlay')
        def check():return frame_checks(prod,self.frame,'id',{'faces_sha256':faces},{'input_sha256':'s'},cfg,pins)
        self.assertEqual(check()['game'],'g');data['pack_sha256']='other'
        with self.assertRaises(ValueError):check()
        data['pack_sha256']='world';data['camera_overlay_sha256']='other'
        with self.assertRaises(ValueError):check()
    def test_route_needs_real_notes_and_bound_recording_never_auto_passes(self):
        status={'job':'j','inputs':{'world':'w','archive':'a'}}
        self.assertTrue(assess(status,None,None,None,None)['state'].startswith('pending'))
        for n in ('rec','route'): (self.root/n).write_bytes(n.encode())
        args=[{'job':'j','reviewer':'r','worldSHA256':'w','engineArchiveSHA256':'a',
               'recordingSHA256':digest(b'rec'),'routeSHA256':digest(b'route'),
               'observations':{k:{'whatITried':'unit-only','whatISaw':'unit-only','timeMs':0}
                for k in ('walk','run','fly','turn','near','far')}},self.root/'rec',self.root/'route','r']
        self.assertIsNone(assess(status,*args)['passes'])
        del args[0]['observations']['turn']
        with self.assertRaises(ValueError):assess(status,*args)
        (self.root/'rec').write_bytes(b'changed')
        with self.assertRaises(ValueError):assess(status,*args)
    def test_no_atmosphere_signoff_for_current_or_unapproved_probe(self):
        fixed=presentation_policy('9f42f12f8fad639e2b6836164886474b4bf1cd02d9b730549eef5137d24fc62f')
        self.assertEqual((fixed['timeOfDay'],fixed['cloudDensity']),(.47,0))
        self.assertFalse(fixed['eligibleForReleaseAppearance'])
        self.assertFalse(self.policy['eligibleForReleaseAppearance'])
