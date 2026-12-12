"""Stage the P14 pilot ground and background blocks without reauthoring campus data."""
from __future__ import annotations

import argparse
from collections import defaultdict
from copy import copy
import hashlib
import json
from pathlib import Path
from math import floor, isclose
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory


def write(root, relative, data):
    contents = (json.dumps(data, sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n").encode()
    path = root / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(contents)
    return {"file": relative, "sha256": hashlib.sha256(contents).hexdigest(), "bytes": len(contents)}


def stage(source, pack, checkpoint, out, seam_fixture=False, lighting_details=False):
    # The existing appearance compiler owns the surface geometry, datum and
    # materials. This adapter supplies a rectangular extent, not new grades.
    sys.path[:0] = [str(source / "world-three/truth"), str(source)]
    from compile import Scene
    from context import Mesh, proxies, terrain
    from shapely.geometry import box, LineString

    if out.exists() and any(out.iterdir()):
        raise ValueError("stage in a new directory")
    manifest = json.loads((checkpoint / "manifest.json").read_bytes())
    if not isinstance(manifest["cameras"], dict):
        raise ValueError("expected the pinned pilot's keyed camera manifest")
    scene = Scene(pack)
    specs = [scene.spec(name) for name in ("bookshop", "library-sw")]
    for spec in specs:
        pose = spec["cameras"][0]
        if manifest["cameras"][pose["id"]] != pose or manifest["source_commit"] != spec["map_commit"]:
            raise ValueError("checkpoint and ground do not share the same pinned camera and source")

    size = 64
    area = box(-128, -704, 384, -128)
    ground = Mesh()
    height, triangles = terrain(scene, specs, ground, area)
    if seam_fixture:
        # A real north-south campus pedestrian segment, not a panorama pose.
        way = scene.polygon(scene.lookup("ways", "仙林/way/0490"))
        crossing = way.intersection(LineString([(-128, -192), (384, -192)]))
        start = way.interpolate(way.project(crossing) + (-1 if way.coords[-1][1] < way.coords[0][1] else 1))
        if crossing.geom_type != "Point" or not start.y > crossing.y:
            raise ValueError("pedestrian seam fixture no longer matches the source")
        y = height(start.x, start.y) + 1.6
        manifest["cameras"]["seam"] = {
            "position": [start.x, y, -start.y], "target": [crossing.x, y, -crossing.y], "vfov": 62,
        }

    def mesh_data(mesh, is_ground):
        return {
            "schema": "world-three-context/v1",
            "positions_enu": [c for v in mesh.positions for c in v],
            "groups": [
                {"id": mat, "color": scene.materials[mat]["base_color"], "indices": idx,
                 "roughness": scene.materials[mat]["roughness"], "support": is_ground and mat != "water"}
                for mat, idx in sorted(mesh.groups.items())
            ],
        }

    vertices = list(ground.positions)
    edges = defaultdict(int)
    area2 = 0.0
    for indices in ground.groups.values():
        for i in range(0, len(indices), 3):
            a, b, c = indices[i:i + 3]
            ax, ay, _ = vertices[a]
            bx, by, _ = vertices[b]
            cx, cy, _ = vertices[c]
            area2 += (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
            for q, r in ((a, b), (b, c), (c, a)):
                edges[tuple(sorted((q, r)))] += 1

    def on_same_border(p, q):
        return any(p[axis] == q[axis] == area.bounds[k] for k, axis in enumerate((0, 1, 0, 1)))

    if not isclose(area2 / 2, area.area, abs_tol=0.00001) or any(
        count != (1 if on_same_border(vertices[a], vertices[b]) else 2)
        for (a, b), count in edges.items()
    ):
        raise ValueError("ground fails welded area and edge-incidence checks")

    ground_data = mesh_data(ground, True)
    if lighting_details:
        from context import trees, library_row
        from entries import install
        from riser_paint import bind_risers
        rows, _ = trees(scene, area, height)
        rows.extend(library_row(scene, area, height, rows))
        ground_data["trees"] = rows
        ground_data["plant_camera"] = manifest["cameras"]["P4"]["position"]
        for g in ground_data["groups"]:
            g["ground_triangles"] = len(g["indices"]) // 3
        for entry in scene.entries:
            install(ground_data, entry, scene.seat(entry.owner), scene.materials[entry.material])
        bind_risers(ground_data, scene.entries, scene.seat)
        # Identify the actual raised forms, using the same map entry geometry;
        # ordinary coplanar ground never casts onto itself.
        for g in ground_data["groups"]:
            g["support"] = g["id"] != "water"
            g["shadow_triangles"] = []
            for entry in scene.entries:
                if g["id"] != entry.material:
                    continue
                from shapely.geometry import Point
                for i in range(0, len(g["indices"]), 3):
                    ids = g["indices"][i:i+3]
                    pts = [ground_data["positions_enu"][v*3:v*3+3] for v in ids]
                    x,y = (sum(q[a] for q in pts) / 3 for a in (0,1))
                    if entry.area.covers(Point(x, y)):
                        g["shadow_triangles"].append(i // 3)
            g["shadow_triangles"] = sorted(set(g["shadow_triangles"]))
        with TemporaryDirectory(prefix="world-light-stage-") as temp:
            base = Path(temp)
            write(base, "source.json", ground_data)
            subprocess.run(["node", str(Path(__file__).with_name("export-lighting-actors.mjs").resolve()),
                            str(source), str(base / "source.json"), str(base / "actors.json")], check=True)
            manifest["lightingActors"] = write(out, "lighting-actors.json", json.loads((base / "actors.json").read_bytes()))
        del ground_data["trees"], ground_data["plant_camera"], ground_data["riser_paint"]
    manifest["context"] = write(out, "ground.json", ground_data)
    x0, n0, x1, n1 = area.bounds
    manifest["terrain"] = {"bounds": [x0, -n1, x1, -n0], "minimumUp": min(v[2] for v in vertices)}
    manifest["ground_source"] = subprocess.check_output(["git", "-C", str(source), "rev-parse", "HEAD"], text=True).strip()
    bins = defaultdict(list)
    missing_proxies = []
    for feature in scene.layers["buildings"]:
        if not feature["geometry"] or feature["properties"]["id"] in scene.hosts.values():
            continue
        footprint = scene.polygon(feature)
        if footprint.intersects(area):
            key = feature["properties"]["id"]
            author_file = source / "twin/buildings" / (key.split("/", 1)[1] + ".json")
            if not author_file.is_file():
                missing_proxies.append(key)
                continue
            c = footprint.centroid
            bins[floor(c.x / size), floor(-c.y / size)].append(feature)

    chunks = []
    background = copy(scene)
    for (col, row), features in sorted(bins.items()):
        # Keep each proxy whole, even when it extends outside its owner cell.
        # Schedule against its actual bounding box, not its centroid cell.
        background.layers = {**scene.layers, "buildings": features}
        mesh = Mesh()
        proxies(background, area, mesh)
        if not mesh.positions:
            continue
        xs, ns, _ = zip(*mesh.positions)
        bounds = [min(xs), -max(ns), max(xs), -min(ns)]
        ref = write(out, f"blocks/{col}_{row}.json", mesh_data(mesh, False))
        chunks.append({**ref, "bounds": bounds})
    manifest["chunks"] = chunks
    manifest["missing_proxy_authors"] = sorted(missing_proxies)

    # Two authored assets use a shared bundle and are not tied to camera mode.
    for row in manifest["models"]:
        file = checkpoint / row["file"]
        data = file.read_bytes()
        if hashlib.sha256(data).hexdigest() != row["sha256"]:
            raise ValueError("checkpoint model checksum mismatch")
        shutil.copyfile(file, out / row["file"])
        model_pose = manifest["cameras"][row["cameras"][0]]["position"]
        e, _, s = model_pose
        # Keep each authored asset eligible when approaching it from any camera.
        # These are conservative load ranges about the signed pilot cameras,
        # not physical footprint bounds.
        row["bounds"] = [e - 52, s - 52, e + 52, s + 52]
        row["bytes"] = len(data)
    shutil.copytree(checkpoint / "basis", out / "basis")
    write(out, "manifest.json", manifest)
    print(json.dumps({"triangles": triangles, "ground_bytes": manifest["context"]["bytes"],
                      "coverage_m2": area.area, "proxy_blocks": len(chunks),
                      "proxy_bytes": sum(c["bytes"] for c in chunks), "missing_proxy_authors": len(missing_proxies)}, sort_keys=True))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("source", "pack", "checkpoint", "out"):
        p.add_argument("--" + name, required=True, type=Path)
    p.add_argument("--seam-fixture", action="store_true", help="add a QA-only spawn on a real pedestrian seam")
    p.add_argument("--lighting-details", action="store_true", help="include authored stair and instanced casters")
    a = p.parse_args()
    stage(a.source.resolve(), a.pack.resolve(), a.checkpoint.resolve(), a.out.resolve(), a.seam_fixture, a.lighting_details)
