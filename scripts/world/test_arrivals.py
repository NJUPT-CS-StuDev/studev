import copy
import json
from pathlib import Path
import struct
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from arrivals import SOURCE_AXES, PROJECT, SURFACES, LAYOUT, WorldGrid, compile_index, utm50n


def compress(blob):
    return subprocess.run(['zstd','-qc'],input=blob,check=True,stdout=subprocess.PIPE).stdout


def encoded(obj):
    return json.dumps(obj).encode('utf8')


class Arrivals(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.pack=Path(self.tmp.name)/'world.pack';self.pack.write_bytes(b'local-fixture')
        self.gc={'crs':'EPSG:32650','x0':-1,'z0':0,'w':3,'h':2,'datum_height_m':33.5,
                 'origin_easting_northing':[500000,0]}
        self.grid={**self.gc,'cell_size_m':1,'axes':{'+x':'east','+y':'up','+z':'north'},'point_to_cell':dict(PROJECT)}
        self.meta={**self.gc,'format':'njupt-campus-columns','version':1,'arrays':LAYOUT,'surfaces':SURFACES}
        self.planes=struct.pack('<6h6h6B6H6h6h6B',*([7]*6+[-32768]*6+[1]*6+[0]*6+[0]*6+[-32768]*6+[0]*6))
        self.parts={'campus.bin':compress(self.planes),'campus.json':encoded(self.meta),
            'finished.json':encoded({'schema':'finished-grade-feasibility/1','units_per_m':8,'nodes':{},'columns':[]}),
            'interiors.json':encoded({'version':1,'bytes':0,'levels':[],'flights':[]}),
            'interiors.bin':compress(b''), 'landmarks.json':encoded({'schema':1,'solid':[],'subjects':[]}),
            'vegetation.json':encoded({'version':1,'clear_surfaces':[1],'anchors':[],'templates':[]})}
        self.f={'type':'Feature','geometry':{'type':'Point','coordinates':[117.,0.]},'properties':{'id':'court','category':'景观'}}
        self.doc={'type':'FeatureCollection','format':'njupt-world-places/1','coordinates':dict(SOURCE_AXES),'version':'world-v9.0.0',
            'source_commit':'c'*40,'features':[self.f], 'world':{'format':'luanti-world-pack/1','pack':'world.pack','sha256':'a'*64,
            'bytes':self.pack.stat().st_size,'grid':self.grid}}

    def index(self):
        with patch('arrivals.read_payload',return_value=self.parts):return compile_index(self.doc,self.pack,'a'*64,'b'*64)

    def test_flat_paving_replaces_ground_and_moves_clearance_with_it(self):
        grade=json.loads(self.parts['finished.json'])
        grade['columns']=[[0,0,8,'paved']]
        grade['nodes']['paved']=[6,2,'stone','paving']
        self.parts['finished.json']=encoded(grade)
        self.assertEqual(self.index()['places']['court'],[0,10,0])
        self.parts['landmarks.json']=encoded({'schema':1,'solid':[[0,12,0]],'subjects':[]})
        self.assertNotIn('court',self.index()['places'])
        self.parts['landmarks.json']=encoded({'schema':1,'solid':[],'subjects':[]})
        grade['nodes']['paved'].append([[-.5,-.5,-.5,0,.25,.5]])
        self.parts['finished.json']=encoded(grade)
        self.assertNotIn('court',self.index()['places'])

    def test_spawn_uses_authored_cell_not_place_and_refuses_unverifiable(self):
        def pair():
            with patch('arrivals.read_payload', return_value=self.parts):
                return compile_index(self.doc, self.pack, 'a'*64, 'b'*64, with_spawn=True)
        self.assertIsNone(pair()[1])
        self.meta['spawn'] = [-0.2, 0.8]
        self.parts['campus.json'] = encoded(self.meta)
        index, spawn = pair()
        self.assertEqual(spawn, [-1, 9, 0])
        self.assertEqual(index['places']['court'], [0, 9, 0])
        self.parts['landmarks.json'] = encoded({'schema':1, 'solid':[[-1,9,0]], 'subjects':[]})
        self.assertIsNone(pair()[1])

    def test_projection_matches_independent_proj_values(self):
        for lon,lat,e,n in [(117,0,500000,0),(118.9262688,32.1084656,681746.8733888213,3554082.6456520674),
                (118.9267673,32.1135191,681783.8961812604,3554643.7776848036),(120,83.5,537898.6633344609,9273261.9088554),
                (114,14,175896.00564254232,1549780.3924326028)]:
            with self.subTest(lon=lon):xy=utm50n(lon,lat);self.assertAlmostEqual(e,xy[0],places=6);self.assertAlmostEqual(n,xy[1],places=6)

    def test_exact_cell_and_bounded_vertical_source(self):
        out=self.index()
        self.assertEqual(out['places'],{'court':[0,9,0]})
        self.assertEqual(out['source']['worldSha256'],'a'*64)
        self.assertEqual(out['unavailable'],{})
        self.f['geometry']['coordinates']=[116.9999995,0]
        self.assertEqual(self.index()['places']['court'],[-1,9,0]) # floor, not integer truncation
        self.f['geometry']['coordinates']=[116.99,0]
        self.assertEqual(self.index()['unavailable'],{'court':'outside-grid'}) # never edge-clamp

    def test_approximate_or_indoor_reference_not_routed(self):
        for why in ({'category':'商店'},{'category':'景观','position_scope':'precinct'},{'category':'校门','floor_sector':'north'},
                {'category':'停车场','name':'地下停车场'},{'category':'停车场','aliases':['业主专用停车场']}):
            self.f['properties']={'id':'x',**why};self.assertEqual(self.index()['unavailable'],{'x':'reference-only'})

    def test_refuses_occupied_cells_without_swapping_to_neighbour(self):
        for plane,ofs,fmt,value in [('water',12+2,'<h',7),('surf',24+1,'B',7),('building',30+2,'<H',1)]:
            raw=bytearray(self.planes);struct.pack_into(fmt,raw,ofs,value);self.parts['campus.bin']=compress(raw)
            with self.subTest(plane=plane): self.assertEqual(self.index()['unavailable'],{'court':'unsafe-support'})
        self.parts['campus.bin']=compress(self.planes)
        overlays=[('landmarks.json',{'schema':1,'solid':[[0,9,0]],'subjects':[]}),
            ('vegetation.json',{'version':1,'clear_surfaces':[1],'anchors':[[1,7,0,1,'planted','tree']],'templates':[{'spans':[[-1,0,2,3,2]]}]}),
            ('interiors.json',{'version':1,'bytes':1,'levels':[{'x':0,'z':0,'w':1,'h':1,'y':7,'height':4,'offset':0}],'flights':[]}),
            ('interiors.json',{'version':1,'bytes':0,'levels':[],'flights':[{'x':-1,'z':0,'y':7,'rise':2,'dx':1,'dz':0}]})]
        for fn,overlay in overlays:
            old=self.parts.copy();self.parts[fn]=encoded(overlay)
            if overlay.get('bytes')==1:self.parts['interiors.bin']=compress(bytes([3]))
            with self.subTest(overlay=fn):self.assertEqual(self.index()['unavailable'],{'court':'unsafe-support'})
            self.parts=old

    def test_refuses_mixed_sources_and_ambiguous_ids(self):
        self.doc['world']['sha256']='d'*64
        with self.assertRaisesRegex(ValueError,'different world'):self.index()
        self.doc['world']['sha256']='a'*64
        self.grid['datum_height_m']=0
        with self.assertRaisesRegex(ValueError,'published grid'):self.index()
        self.grid['datum_height_m']=33.5
        self.doc['features'].append(copy.deepcopy(self.f))
        with self.assertRaisesRegex(ValueError,'duplicate'):self.index()

    def test_rejects_unsupported_metadata_rehearsal_sidecar_and_invalid_points(self):
        for coords in ([True,0],[117,float('nan')],[117,0,7],[-181,0]):
            self.f['geometry']['coordinates']=coords
            with self.assertRaises(ValueError):self.index()
        with self.assertRaisesRegex(ValueError,'unsupported authored'):
            compile_index({'places':{'x':[1,2,3]}},self.pack,'a'*64,'b'*64)
