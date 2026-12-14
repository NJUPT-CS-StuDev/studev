"""Compile public outdoor references to verified voxel arrivals, never nearest-place guesses."""
from collections import defaultdict
from math import asinh, atanh, atan2, cos, cosh, floor, hypot, isfinite, radians, sin, sinh, sqrt, tan
import json
import re
import struct
import subprocess
import tarfile
import tempfile

# These categories describe outdoor destinations. An office/shop address, district
# centroid, subway station, or an unlabeled floor is not evidence of a public door.
OUTDOOR = {"公交站", "校门", "景观", "停车场"}
# The broad parking category also covers indoor/underground/restricted facilities.
# Surface terrain above a labeled underground car park is not its arrival.
NOT_PUBLIC_SURFACE = re.compile(r"地下|室内|停车楼|立体车库|机械车库|内部专用|业主专用|不对外|非开放|私家|仅限|专用|\bB[1-9]\d*\b", re.I)


def public_surface(prop):
    labels = [prop['id'], prop.get('name',''), *prop.get('aliases',())]
    need(all(isinstance(label,str) for label in labels),"invalid place label")
    return (prop.get('category') in OUTDOOR
        and not any(prop.get(k) for k in ('position_scope','site_scope','floor_sector','floor','level'))
        and not any(NOT_PUBLIC_SURFACE.search(label) for label in labels))


SOURCE_AXES = {"axis_order": ["longitude", "latitude"], "crs": "EPSG:4326",
               "semantics": "authored-reference-not-navigation", "units": "degrees"}
PROJECT = {"bounds": "x0 <= x < x0 + w and z0 <= z < z0 + h", "project_from": "EPSG:4326",
           "x": "floor(easting - origin_easting_northing[0])", "z": "floor(northing - origin_easting_northing[1])"}
LAYOUT = ["ground:i16","water:i16","surf:u8","building:u16","base:i16","top:i16","colour:u8"]
SURFACES = ["grass","green","paving","concrete","asphalt","path","steps","water"]


def need(condition, message):
    if not condition:
        raise ValueError(message)


def utm50n(lon, lat):
    """EPSG:32650 (WGS84, CM=117°, k0=.9996). Sixth-order Krüger transverse Mercator."""
    need(114 <= lon <= 120 and 0 <= lat <= 84, "coordinate outside UTM 50N")
    f = 1/298.257223563
    n = f/(2-f)
    e = sqrt(f*(2-f))
    a = 6378137/(1+n)*(1+n**2/4+n**4/64+n**6/256)
    alpha = (
        n/2-2*n**2/3+5*n**3/16+41*n**4/180-127*n**5/288+7891*n**6/37800,
        13*n**2/48-3*n**3/5+557*n**4/1440+281*n**5/630-1983433*n**6/1935360,
        61*n**3/240-103*n**4/140+15061*n**5/26880+167603*n**6/181440,
        49561*n**4/161280-179*n**5/168+6601661*n**6/7257600,
        34729*n**5/80640-3418889*n**6/1995840, 212378941*n**6/319334400)
    lam = radians(lon-117)
    tau = tan(radians(lat))
    sig = sinh(e*atanh(e*tau/hypot(1,tau)))
    t = tau*hypot(1,sig)-sig*hypot(1,tau)
    xi = atan2(t,cos(lam)); eta = asinh(sin(lam)/hypot(t,cos(lam)))
    east, north = eta, xi
    for j,c in enumerate(alpha,1):
        east += c*cos(2*j*xi)*sinh(2*j*eta)
        north += c*sin(2*j*xi)*cosh(2*j*eta)
    return 500000 + .9996*a*east, .9996*a*north


def read_payload(pack):
    root = 'luanti/games/njupt/mods/campus/'
    fields = {'campus.json','campus.bin','interiors.json','interiors.bin','landmarks.json','vegetation.json','finished.json'}
    out = {}
    with subprocess.Popen(['zstd','-qd','-c',str(pack)],stdout=subprocess.PIPE) as proc:
        try:
            with tarfile.open(fileobj=proc.stdout,mode='r|') as tar:
                for item in tar:
                    name=item.name.removeprefix(root)
                    if item.name != root+name or name not in fields:
                        continue
                    need(item.isfile() and name not in out and item.size<=25_000_000, "invalid campus payload")
                    out[name]=tar.extractfile(item).read()
            while proc.stdout.read(65536): pass
        finally: proc.stdout.close()
        need(proc.wait()==0 and fields==out.keys(),"incomplete world geometry")
    return out


def decompress(raw,size):
    need(type(size) is int and 0<=size<=64_000_000,"unexpected plane dimensions")
    with tempfile.TemporaryFile() as input_file:
        input_file.write(raw);input_file.seek(0)
        with subprocess.Popen(['zstd','-qd','-c'],stdin=input_file,stdout=subprocess.PIPE) as proc:
            try: result=proc.stdout.read(size+1)
            finally: proc.stdout.close()
            need(proc.wait()==0 and len(result)==size,"invalid compressed plane")
    return result


class WorldGrid:
    def __init__(self, payload, grid):
        h=json.loads(payload['campus.json']);self.h=h
        need(h['format']=='njupt-campus-columns' and h['version']==1 and h['arrays']==LAYOUT
            and h['surfaces']==SURFACES and h['crs']=='EPSG:32650', "unsupported world column contract")
        need(isinstance(grid,dict) and grid.get('point_to_cell')==PROJECT and grid.get('cell_size_m')==1
            and grid.get('axes')=={'+x':'east','+y':'up','+z':'north'} and
            all(grid.get(k)==h[k] for k in ('origin_easting_northing','x0','z0','w','h','crs','datum_height_m')),
            "published grid differs from packed world")
        need(all(type(h[k]) is int for k in ('x0','z0','w','h')) and h['w']>0 and h['h']>0,"invalid world bounds")
        self.count=h['w']*h['h'];self.planes=decompress(payload['campus.bin'],12*self.count)
        # The renderer replaces the entire column's ground height when it lays paving.
        # A cut tread has several elevations, so it has no single verified landing face.
        grade=json.loads(payload['finished.json'])
        need(grade['schema']=='finished-grade-feasibility/1' and grade['units_per_m']==8,"unsupported paving schema")
        self.finished={}
        for x,z,y,key in grade['columns']:
            material=grade['nodes'][key]
            need(type(y) is int and 1<=material[1]<=8,"invalid paving column")
            self.finished[x,z]=y if len(material)==4 else None
        self.interior=json.loads(payload['interiors.json'])
        need(self.interior['version']==1,"unsupported interior schema")
        self.cells=decompress(payload['interiors.bin'],self.interior['bytes'])
        for lv in self.interior['levels']:
            need(lv['offset']>=0 and lv['w']>0 and lv['h']>0 and lv['offset']+lv['w']*lv['h']<=len(self.cells),'invalid indoor raster')
        lm=json.loads(payload['landmarks.json']);need(lm['schema']==1,"unsupported landmark schema")
        self.solid={tuple(p) for p in lm['solid']}
        self.solid.update(tuple(p['pos']) for s in lm['subjects'] for p in s['parts'])
        layer=json.loads(payload['vegetation.json']);need(layer['version']==1,"unsupported vegetation schema")
        self.clear=set(layer['clear_surfaces']);self.trees=defaultdict(list)
        for tx,gy,tz,idx,*_ in layer['anchors']:
            need(1<=idx<=len(layer['templates']),"invalid vegetation template")
            for dx,dz,lo,hi,_mat in layer['templates'][idx-1]['spans']:
                self.trees[tx+dx,tz+dz].append((gy+lo,gy+hi))
        self.stairs=defaultdict(list)
        for flight in self.interior['flights']:
            for k in range(flight['rise']):
                self.stairs[flight['x']+k*flight['dx'],flight['z']+k*flight['dz']].append(flight['y']+k)

    def inside(self,x,z):
        return self.h['x0']<=x<self.h['x0']+self.h['w'] and self.h['z0']<=z<self.h['z0']+self.h['h']

    def arrival(self,x,z):
        if not self.inside(x,z):return None
        i=(z-self.h['z0'])*self.h['w']+x-self.h['x0'];n=self.count
        unpack=struct.unpack_from
        g=unpack('<h',self.planes,2*i)[0];water=unpack('<h',self.planes,2*n+2*i)[0]
        surface=self.planes[4*n+i];building=unpack('<H',self.planes,5*n+2*i)[0]
        g=self.finished.get((x,z),g)
        if g is None or water!=-32768 or surface>=7 or building or not -30900<=g+2<=30900:return None
        if any((x,y,z) in self.solid for y in range(g,g+5)):return None
        if surface in self.clear and any(lo<=g+4 and hi>=g+1 for lo,hi in self.trees.get((x,z),())):return None
        for lv in self.interior['levels']:
            a,b=x-lv['x'],z-lv['z']
            if (0<=a<lv['w'] and 0<=b<lv['h'] and lv['y']<=g+4 and g<=lv['y']+lv['height']
                and self.cells[lv['offset']+b*lv['w']+a]&127):return None
        if any(y+3>=g and y<=g+4 for y in self.stairs.get((x,z),())):return None
        return [x,g+2,z]


def compile_index(doc, pack, world_sha, places_sha, *, with_spawn=False):
    need(doc.get('type')=='FeatureCollection' and doc.get('format')=='njupt-world-places/1' and
         doc.get('coordinates')==SOURCE_AXES and isinstance(doc.get('features'),list)
         and re.fullmatch(r'[0-9a-f]{40}',doc.get('source_commit',''))
         and re.fullmatch(r'world-v[0-9][0-9A-Za-z.-]*',doc.get('version','')),"unsupported authored place index")
    declared=doc['world']
    need(declared['format']=='luanti-world-pack/1' and declared['pack']=='world.pack' and
        declared['bytes']==pack.stat().st_size and declared['sha256']==world_sha,"places belong to a different world")
    mesh=WorldGrid(read_payload(pack),declared['grid']);h=mesh.h
    arrivals={}; unavailable={}; seen=set()
    for feature in doc['features']:
        prop=feature['properties'];geom=feature['geometry'];ident=prop['id']
        need(isinstance(ident,str) and ident and ident not in seen,"duplicate or empty place ID")
        seen.add(ident)
        need(feature.get('type')=='Feature' and geom.get('type')=='Point' and isinstance(geom.get('coordinates'),list)
             and len(geom['coordinates'])==2 and all(type(v) in (int,float) and isfinite(v) for v in geom['coordinates']),
             'invalid WGS84 point')
        lon,lat=geom['coordinates'];need(-180<=lon<=180 and -90<=lat<=90,"invalid WGS84 range")
        reason='outside-grid'
        if 114<=lon<=120 and 0<=lat<=84:
            e,n=utm50n(lon,lat);x=floor(e-h['origin_easting_northing'][0]);z=floor(n-h['origin_easting_northing'][1])
            if mesh.inside(x,z):
                reason='reference-only'
                if public_surface(prop):
                    p=mesh.arrival(x,z)
                    if p is not None:
                        arrivals[ident]=p;continue
                    reason='unsafe-support'
        unavailable[ident]=reason
    index = {'format':'studev-world-arrivals/1','source':{'version':doc['version'],'commit':doc['source_commit'],
        'placesSha256':places_sha,'worldSha256':world_sha},'places':arrivals,'unavailable':unavailable}

    if not with_spawn:
        return index
    authored=h.get("spawn")
    if not (isinstance(authored,list) and len(authored)==2 and
            all(type(n) in (int,float) and isfinite(n) for n in authored)):
        return index, None
    # The campus mod floors the authored spawn X/Z and places feet at ground + 2.
    # Use its exact cell or refuse, never the nearby public place label.
    return index, mesh.arrival(*(floor(n) for n in authored))
