"""Reconcile the stair smoke's ResourceTiming with actual local HTTP bodies."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
from urllib.parse import parse_qs

LOCK = "d26465782547a9862c30a02d4bd8611c9631928a58fba2739ec07afa35bdf66d"
NAMES = ["ordinary", "walk"] + [
    f"{camera}-{shadow}-{ao}"
    for camera in ["west-profile", "P4"]
    for shadow in ["off", "on"]
    for ao in ["off", "on"]
]


def matches(case, backend, row):
    flags = parse_qs((row["run"] or "").lstrip("?"))
    if flags.get("backend") != [backend]:
        return False
    if case in ("ordinary", "walk"):
        return flags.get("camera") == ["walk-stair"] and (
            flags.get("light-check") == ["walk"] if case == "walk" else "light-check" not in flags
        )
    camera, shadow, ao = case.rsplit("-", 2)
    return (flags.get("camera"), flags.get("shadow-check"), flags.get("ao-check")) == (
        [camera], [shadow], [ao]
    )


def audit(case, backend, data, entries):
    assert data["manifestSha"] == LOCK and data["backend"] == backend
    assert data["buffer"] == [480, 270]
    by_path = defaultdict(list)
    for row in entries:
        if matches(case, backend, row):
            by_path[row["path"]].append(row)
    resources = data["resources"]
    assert len(resources) == len({r["path"] for r in resources})
    coding = {}
    for r in resources:
        exact = {row["encoding"] for row in by_path[r["path"]]
                 if row["status"] == r["status"] == 200
                 and row["encoded"] == r["encoded"] and row["decoded"] == r["decoded"]}
        assert len(exact) == 1, (case, r["path"], r, by_path[r["path"]])
        assert r["encoded"] > 0 and r["transfer"] >= r["encoded"]
        coding[r["path"]] = exact.pop()

    def cut(mark, source):
        if source is None:
            assert mark not in data["marks"]
            return None
        t = data["marks"][mark]["at"]
        done = [r for r in resources if r["end"] <= t]
        in_flight = sum(r["start"] <= t < r["end"] for r in resources)
        assert len(done) == source["bodies"]
        assert sum(r["encoded"] for r in done) == source["encoded"]
        assert sum(r["decoded"] for r in done) == source["decoded"]
        gzip = sum(r["encoded"] for r in done if coding[r["path"]] == "gzip")
        assert gzip > 0
        return dict(source, gzip=gzip, identity=source["encoded"]-gzip,
                    markMs=round(t, 3), inFlightCompletingByEnd=in_flight)

    return {
        "mode":case, "backend":backend, "buffer":data["buffer"], "manifestSha":LOCK,
        "near":cut("initial-spawn-models-submitted",data["near"]),
        "motion":cut("first-motion-submitted",data["motion"]),
        "firstSceneSubmissionMs":None if data["check"] is None else round(data["marks"]["first-scene-submission"]["at"],3),
        "activeShadows":None if data["check"] is None else data["check"]["shadows"],
        "activeContactAo":None if data["check"] is None else data["check"]["contactAo"],
    }


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root", type=Path)
    args = p.parse_args()
    results = []
    for backend in ["webgl2", "webgpu"]:
        d = args.root / backend
        entries = [json.loads(line) for line in (d/"http.jsonl").read_text().splitlines()]
        summary = json.loads((d/"route.json").read_text().splitlines()[-1])
        assert summary["backend"] == backend and summary["fixedBoots"] == 8
        assert summary["finish"][0] >= 65.08 and summary["finish"][1]-summary["start"][1] > 4.60
        receipts = [audit(n,backend,json.loads((d/f"{n}.json").read_bytes()),entries) for n in NAMES]
        results.append({"route":summary,"receipts":receipts})
    print(json.dumps(results,indent=2))
