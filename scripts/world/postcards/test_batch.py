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
from blind import prepare, bind, digest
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
    def issue(self):
        self.key=prepare(self.root,'job',self.frames,self.name,self.policy,partial=True)
        self.issued=self.root/'review'; self.code=next(iter(self.key['pairs']))
        sha=self.key['pairs'][self.code]['pair']
        self.answer={'id':self.code,'imageSHA256':sha,'identifiedPlace':'unknown','likeness':'uncertain',
                     'firsthandObservation':'synthetic test only','differences':['synthetic fixture colors differ']}
        self.reply={'reviewer':self.name,'packetSHA256':self.key['packetSHA256'],'answers':[self.answer]}
        self.att={'reviewer':self.name,'packetSHA256':self.key['packetSHA256'],'model':self.model,
                  'independent':True,'visionRunRef':'unit-only','openedPairSHA256':[sha]}
    def check(self):
        return bind(self.issued,self.reply,self.name,self.att)
    def test_private_packet_only_contains_reencoded_rasters_and_neutral_digest_list(self):
        self.issue()
        with zipfile.ZipFile(self.issued/'reviewer.zip') as z:
            self.assertEqual(set(z.namelist()),{self.code+'.png','pairs.json'})
            self.assertEqual(set(json.loads(z.read('pairs.json'))[0]),{'id','imageSHA256'})
            image=Image.open(io.BytesIO(z.read(self.code+'.png')))
            self.assertEqual(image.size,(48,16)); self.assertEqual(image.info,{})
            self.assertNotIn(b'hidden-title',z.read('pairs.json'))
        r=self.check()
        self.assertEqual((r['checkedAnswers'],r['unreviewedOfTwenty'],r['passes']),(1,19,None))
        self.assertEqual(r['answers'][0]['captureSHA256'],self.frames[0][2]['capture'])
        self.assertFalse(r['eligibleForReleaseAppearance']); self.assertTrue(r['routePlayback'].startswith('pending'))
    def test_complete_twenty_issued_once_without_a_score(self):
        frames=[(f'unit-slot-{i}',self.frame,self.frames[0][2]) for i in range(20)]
        key=prepare(self.root,'job',frames,self.name,self.policy)
        self.assertEqual(len(key['pairs']),20)
        self.assertEqual(len({r['scene'] for r in key['pairs'].values()}),20)
        self.assertFalse(key['partial'])
        with self.assertRaises(ValueError):prepare(self.root,'job',frames,self.name,self.policy)
    def test_partial_not_a_release_packet(self):
        with self.assertRaises(ValueError):prepare(self.root,'job',self.frames,self.name,self.policy)
    def test_tamper_and_duplicate_refused(self):
        self.issue(); self.reply['answers']*=2
        with self.assertRaises(ValueError): self.check()
        self.reply['answers']=self.reply['answers'][:1]; self.reply['packetSHA256']='wrong'
        with self.assertRaises(ValueError): self.check()
        self.reply['packetSHA256']=self.key['packetSHA256']; self.answer['imageSHA256']='wrong'
        with self.assertRaises(ValueError): self.check()
        (self.issued/'reviewer.zip').write_bytes(b'changed')
        with self.assertRaises(ValueError): self.check()
    def test_unseen_wrong_reviewer_or_no_free_observation_rejected(self):
        self.issue(); self.att['openedPairSHA256']=[]
        with self.assertRaises(ValueError):self.check()
        self.att['openedPairSHA256']=[self.answer['imageSHA256']]; self.att['independent']=False
        with self.assertRaises(ValueError):self.check()
        self.att['independent']=True; self.reply['reviewer']='different'
        with self.assertRaises(ValueError):self.check()
        self.reply['reviewer']=self.name; self.answer['firsthandObservation']=''
        with self.assertRaises(ValueError):self.check()
    def test_source_changed_before_blinding(self):
        (self.frame/'game.png').write_bytes(b'not same')
        with self.assertRaises(ValueError):self.issue()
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
