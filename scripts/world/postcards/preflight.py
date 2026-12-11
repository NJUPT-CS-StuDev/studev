#!/usr/bin/env python3
"""Report capture eligibility, not appearance acceptance; read producer Git objects."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import subprocess

ROOT = "bindings/panoramas/"
FILES = {
    "ground": ("schema", "campus-panorama-ground/1"),
    "ground-visual": ("schema", "campus-ground-resection/1"),
    "aerial": ("format", "campus-aerial-resection/1"),
    "views": ("format", "world-panorama-views-v1"),
}
GROUND_KEYS = ("xy_m", "z_m", "heading_deg", "cube_rdf_to_enu")
SHA256 = re.compile(r"[0-9a-f]{64}\Z")


def eligible_view(view):
    if not view or view.get("view_status") != "framed":
        return False
    faces = view.get("faces_sha256", {})
    lens = view.get("frustum", {})
    return (
        set(faces) == set("frblud")
        and all(isinstance(v, str) and SHA256.fullmatch(v) for v in faces.values())
        and all(type(lens.get(k)) is int and lens[k] > 0 for k in ("width", "height"))
        and type(lens.get("vfov")) in (int, float) and 0 < lens["vfov"] < 180
        and type(view.get("ath")) in (int, float) and math.isfinite(view["ath"])
        and type(view.get("atv")) in (int, float) and -90 <= view["atv"] <= 90
        and bool(view.get("features"))
    )


def classify(scene, docs):
    framed = eligible_view(docs["views"]["views"].get(scene))
    if scene.startswith("xl_air_"):
        row = docs["aerial"]["scenes"].get(scene, {})
        return row.get("status", "missing"), framed, "aerial-matched-proof-pending"
    row = docs["ground"]["scenes"].get(scene, {})
    status = row.get("pose_status", "missing")
    if status != "supported_pose":
        return status, framed, "supported-ground-pose-pending"
    visual = docs["ground-visual"]["scenes"].get(scene)
    if (
        not visual or visual.get("scene") != scene or visual.get("status") != status
        or row.get("visual_binding") != f"ground-visual.json#{scene}"
        or not all(k in row and k in visual and row[k] == visual[k] for k in GROUND_KEYS)
        or not SHA256.fullmatch(str(visual.get("input_sha256", "")))
    ):
        return status, framed, "pose-source-disagrees"
    return status, framed, "capture-preflight-ready" if framed else "producer-framing-pending"


def evaluate(repo, ref):
    def git(*args):
        return subprocess.check_output(["git", "-C", str(repo), *args])
    commit = git("rev-parse", "--verify", "--end-of-options", f"{ref}^{{commit}}").decode().strip()
    rows, digests = {}, {}
    for name, (schema_key, schema) in FILES.items():
        raw = git("show", commit + ":" + ROOT + name + ".json")
        docs = json.loads(raw)
        if docs.get(schema_key) != schema:
            raise ValueError(f"{name}: unsupported producer schema")
        rows[name] = docs
        digests[name + ".json"] = hashlib.sha256(raw).hexdigest()
    catalog = json.loads(Path(__file__).with_name("views.json").read_bytes())
    assert len(catalog["views"]) == len({r[0] for r in catalog["views"]}) == 20
    result = []
    for scene, title in catalog["views"]:
        pose, framed, state = classify(scene, rows)
        result.append(dict(scene=scene, title=title, pose=pose, framed=framed, state=state))
    ready = sum(r["state"] == "capture-preflight-ready" for r in result)
    return dict(schema=1, stage="capture-eligibility-only", sourceCommit=commit,
                sourceDigests=digests, target=catalog["target"], registered=len(result),
                supportedGround=sum(r["pose"] == "supported_pose" for r in result),
                readyForProducerCapture=ready, blindReviewsRun=0, blindPasses=0, views=result)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--author", type=Path, required=True)
    ap.add_argument("--ref", required=True)
    ap.add_argument("--require-ready", action="store_true")
    args = ap.parse_args()
    report = evaluate(args.author, args.ref)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if args.require_ready and report["readyForProducerCapture"] != report["registered"]:
        raise SystemExit("At least one view still needs approved producer inputs.")


if __name__ == "__main__":
    main()
