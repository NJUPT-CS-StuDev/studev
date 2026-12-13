"""Check named preview cameras against the actual terrain marked as support.
Static vertical triangle hit only. The production controller must walk separately.
"""
import json
import hashlib
from pathlib import Path
import sys

root = Path(sys.argv[1])
manifest = json.loads((root / "manifest.json").read_bytes())
ref = manifest["context"]
raw = (root / ref["file"]).read_bytes()
assert len(raw) == ref["bytes"] and hashlib.sha256(raw).hexdigest() == ref["sha256"]
terrain = json.loads(raw)
verts = terrain["positions_enu"]
points = [(verts[i], verts[i + 2], -verts[i + 1]) for i in range(0, len(verts), 3)]
triangles = []
assert terrain["schema"] == "world-three-context/v1"
for g in terrain["groups"]:
    if g["support"]:
        assert len(g["indices"]) % 3 == 0
        triangles.extend(tuple(points[g["indices"][i + j]] for j in range(3))
                         for i in range(0, len(g["indices"]), 3))
report = {"source":manifest["ground_source"],"groundSha256":ref["sha256"],
          "collisionMode":"static vertical ray to support triangles only", "cameras":{}}
for name, pose in manifest["cameras"].items():
    x, y, z = pose["position"]
    heights = []
    for a, b, c in triangles:
        dx, dz = b[0] - a[0], b[2] - a[2]
        ex, ez = c[0] - a[0], c[2] - a[2]
        det = dx * ez - dz * ex
        if abs(det) <= 1e-10:
            continue
        u = ((x-a[0])*ez-(z-a[2])*ex)/det
        v = (dx*(z-a[2])-dz*(x-a[0]))/det
        if min(u,v,1-u-v) >= -1e-8:
            h = a[1] + (b[1]-a[1])*u + (c[1]-a[1])*v
            if y-4 <= h <= y+1:  # runtime ray starts eye +1 and extends 5 m
                heights.append(h)
    report["cameras"][name] = {"eye":pose["position"],"staticSupportUp":max(heights,default=None)}
print(json.dumps(report,indent=2))
if any(s["staticSupportUp"] is None for s in report["cameras"].values()):
    sys.exit(1)
