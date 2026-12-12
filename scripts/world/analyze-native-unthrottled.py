"""Check natural appearance streaming and reconcile cold response body bytes."""
import argparse
from bisect import bisect_right
from collections import defaultdict
import json
from pathlib import Path
import shutil

from PIL import Image, ImageStat

ASSET = "/world/next/assets/"
BASIS = [ASSET + "basis/basis_transcoder." + ext for ext in ("js", "wasm")]


def image_stats(path, roi, metric):
    with Image.open(path) as img:
        assert img.size == (960, 760)
        patch = img.convert("L").crop(roi)
        if metric == "spread":
            return max(ImageStat.Stat(patch).stddev)
        return sum(patch.histogram()[:130])


def samples(folder, data):
    frame_stats = []
    trace = data["trace"]
    times = [sample["at"] for sample in trace]
    for frame in data["frames"]:
        time = frame["epochMs"] - data["timeOrigin"]
        if time < 0 or frame["scrollOffsetY"] != 0:
            continue
        w1 = data["camera"] == "W1"
        roi = (180, 250, 780, 600) if w1 else (60, 245, 260, 390)
        metric = "spread" if w1 else "darkPixelCount"
        amount = image_stats(folder / frame["file"], roi, metric)
        eye = trace[max(0,bisect_right(times,time)-1)]["eye"] if time >= times[0] else None
        frame_stats.append({**frame,"navigationMs":round(time,3),"eyeEstimate":eye,metric:round(amount,3)})
    return frame_stats


def reconcile(data, journal):
    codec = {}
    for res in data["resources"]:
        path = res["path"]
        exact = {x["encoding"] for x in journal
                 if x["path"] == path and x["code"] == 200
                 and x["encoded"] == res["encoded"] and x["decoded"] == res["decoded"]}
        assert len(exact) == 1, (path,exact)
        assert res["responseStatus"] == 200
        codec[path] = exact.pop()
    assert len(codec) == len(data["resources"]), "Do not silently double-count duplicate resource entries"
    return codec


def body_count(resources, enc, time):
    complete = [r for r in resources if r["endMs"] <= time]
    in_flight = [r["path"] for r in resources if r["startMs"] <= time < r["endMs"]]
    totals = defaultdict(int)
    for r in complete:
        totals[enc[r["path"]]] += r["encoded"]
    return {"navigationMs":round(time,3),"completedResponses":len(complete),
            "bodyBytes":sum(totals.values()),"gzipBodyBytes":totals["gzip"],
            "identityBodyBytes":totals["identity"],"decodedBytes":sum(r["decoded"] for r in complete),
            "inFlightCompletingByEnd":in_flight}


def check(folder, journal):
    data = json.loads((folder / "trace.json").read_text())
    backend, camera = data["backend"],data["camera"]
    enc = reconcile(data, [r for r in journal if r["run"] == f"{camera}-{backend}"])
    res = {row["path"]:row for row in data["resources"]}
    marks = {"firstSceneSubmissionMs":round(data["start"]["at"],3)}
    if camera == "W1":
        for f in data["required"] + BASIS:
            assert res[f]["endMs"] <= data["nearbyReady"]["at"] + .2
        visible = [f for f in samples(folder,data)
                   if f["navigationMs"] >= marks["firstSceneSubmissionMs"] and f["spread"] > 10]
        assert visible, "No visible W1 compositor witness"
        witness = {"first-scene.png":visible[0]}
    else:
        fs = samples(folder,data)
        visible = [f for f in fs if f["darkPixelCount"] > 2500]
        assert visible and fs[0]["darkPixelCount"] < 50
        first = visible[0]
        pre = [f for f in fs if f["epochMs"] < first["epochMs"]]
        assert pre and pre[-1]["darkPixelCount"] < 50
        assert data["timeOrigin"] + data["attach"]["at"] <= first["epochMs"] < data["input"]["up"]
        assert first["eyeEstimate"] and data["trace"][-1]["eye"][2] > first["eyeEstimate"][2] + 1
        target = res[ASSET+"library-sw.glb"]
        marks.update({"thresholdRequestEye":data["requestPose"]["eye"],"requestStartMs":round(target["startMs"],3),
                      "bodyCompleteMs":round(target["endMs"],3),"libraryBodyBytes":target["encoded"],
                      "attach":{"navigationMs":round(data["attach"]["at"],3),"eye":data["attach"]["eye"]},
                      "firstObservedLibrary":first,"walkEndEye":data["trace"][-1]["eye"]})
        witness = {"before-library.png":pre[-1],"library-visible.png":first}
    cuts = {name:body_count(data["resources"],enc, data[key]["at"])
            for name,key in [("firstMovement","firstMovement"),("initialNearbyReady","nearbyReady")]}
    assert all(not v["inFlightCompletingByEnd"] for v in cuts.values()), cuts
    report = {"browser":data["browser"],"backend":backend,"camera":camera,"manifestSha256":data["manifestSha256"],
              **marks,"witnesses":witness,"cutoffs":cuts}
    if camera == "W1":
        report["firstSceneObservedMs"] = visible[0]["navigationMs"]
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    parser.add_argument("--evidence",type=Path)
    args = parser.parse_args()
    rows = [json.loads(line) for line in (args.run/"http.jsonl").read_text().splitlines()]
    summaries = []
    for backend in ("webgl2","webgpu"):
        for camera in ("W1","seam"):
            folder = args.run/backend/camera
            report = check(folder,rows)
            summaries.append(report)
            if args.evidence:
                target = args.evidence/backend/camera
                target.mkdir(parents=True,exist_ok=True)
                for name,frame in report["witnesses"].items():
                    shutil.copyfile(folder/frame["file"],target/name)
                shutil.copyfile(folder/"trace.json",target/"trace.json")
    if args.evidence:
        shutil.copyfile(args.run/"http.jsonl",args.evidence/"http.jsonl")
        (args.evidence/"summary.json").write_text(json.dumps(summaries,indent=2)+"\n")
    print(json.dumps(summaries,indent=2))
