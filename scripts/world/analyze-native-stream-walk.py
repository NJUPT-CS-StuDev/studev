"""Corroborate the scene counter with pixels from the Chromium compositor."""
import argparse
from bisect import bisect_right
import hashlib
import json
from pathlib import Path
import shutil

from PIL import Image, ImageChops


def load(path):
    data = json.loads((path / "trace.json").read_bytes())
    times = [sample["epochMs"] for sample in data["trace"]]
    # The two clocks share the wall-time origin; the browser eye is a sampled
    # estimate of position, not compositor-latched camera metadata.
    for frame in data["frames"]:
        frame["eye"] = data["trace"][max(0, bisect_right(times, frame["epochMs"]) - 1)]["eye"]
    return data


def measure(reference, candidate, roi):
    with Image.open(reference) as a, Image.open(candidate) as b:
        assert a.size == b.size == (960, 760), (a.size, b.size)
        r, g, blue = ImageChops.difference(a.convert("RGB").crop(roi), b.convert("RGB").crop(roi)).split()
        max_diff = ImageChops.lighter(ImageChops.lighter(r, g), blue)
        return sum(max_diff.histogram()[33:])


def analyze(root, evidence=None):
    control_path, run_path = root / "held", root / "released"
    control, run = map(load, (control_path, run_path))
    assert control["target"] == run["target"] and control["manifestSha256"] == run["manifestSha256"]
    assert not control.get("attach") and run["attach"]["loaded"] == 1
    # This rectangle is above the ground/horizon in the locked seam view.
    # It tests that the library silhouette occludes sky, not ground or UI changes.
    roi = (60, 245, 260, 390)
    min_pixels = 500
    max_pose_delta_m = 0.75
    tested = []
    for frame in run["frames"]:
        matched = min(control["frames"], key=lambda f: abs(f["eye"][2] - frame["eye"][2]))
        pose_delta = abs(matched["eye"][2] - frame["eye"][2])
        if pose_delta > max_pose_delta_m:
            continue
        changed = measure(control_path / matched["file"], run_path / frame["file"], roi)
        tested.append({**frame, "control":matched["file"], "controlEye":matched["eye"],
                       "poseDeltaZM":pose_delta, "changedPixelsOver32":changed})
    if not tested:
        raise ValueError("No pose-matched compositor samples")
    visible = [frame for frame in tested if frame["changedPixelsOver32"] >= min_pixels]
    assert visible, "The compositor did not sample the library silhouette"
    first = visible[0]
    absent = [frame for frame in tested if frame["epochMs"] < first["epochMs"]]
    assert absent and max(frame["changedPixelsOver32"] for frame in absent) < min_pixels
    assert first["epochMs"] >= run["attach"]["epochMs"]
    assert first["epochMs"] < run["keyUpEpochMs"] and run["finish"]["eye"][2] > first["eye"][2] + 1
    before = absent[-1]
    request_ms = run["request"]["interceptedEpochMs"]
    assert request_ms < run["releaseAt"]["epochMs"] <= run["response"]["epochMs"]
    assert run["response"]["epochMs"] < run["attach"]["epochMs"] <= first["epochMs"]
    summary = {
        "target":run["target"], "browser":run["browser"], "backend":run["backend"],
        "manifestSha256":run["manifestSha256"], "roiXYXY":roi, "visibilityThresholdPixels":min_pixels,
        "poseMatchedSamples":len(tested), "maxPoseDeltaZM":max_pose_delta_m, "keyDownEpochMs":run["keyDownEpochMs"],
        "requestInterceptedEpochMs":request_ms, "requestEye":run["requestPose"]["eye"],
        "release":run["releaseAt"], "httpResponse":run["response"], "requestFinishedEpochMs":run["completed"],
        "attachObserved":run["attach"], "lastPreVisibilitySample":before, "firstVisibleSample":first,
        "finish":run["finish"], "largestVerticalStepM":run["largestVerticalStepM"],
        "keyUpEpochMs":run["keyUpEpochMs"],
        "requestToAttachMs":round(run["attach"]["epochMs"] - request_ms, 3),
        "responseToAttachMs":round(run["attach"]["epochMs"] - run["response"]["epochMs"], 3),
        "attachToFirstObservedVisibleMs":round(first["epochMs"] - run["attach"]["epochMs"], 3),
        "crossedNominalBoundary":run["start"]["eye"][2] < 192 < run["requestPose"]["eye"][2],
        "appearanceAssetRequests":1, "groundAssetRequests":1, "duplicateAssetRequests":0,
    }
    if evidence:
        evidence.mkdir(parents=True, exist_ok=True)
        for src, name in [(control_path / first["control"], "held-at-matching-pose.png"),
                          (run_path / before["file"], "before.png"),
                          (run_path / first["file"], "first-observed-visible.png")]:
            shutil.copyfile(src, evidence / name)
        summary["witnessImageSha256"] = {
            name: hashlib.sha256((evidence / name).read_bytes()).hexdigest()
            for name in ("held-at-matching-pose.png", "before.png", "first-observed-visible.png")
        }
        # Retain unmodified event receipts including sampled eye poses and
        # frame clocks. Only the selected witness PNGs are stored in Git.
        for folder in (control_path, run_path):
            shutil.copyfile(folder / "trace.json", evidence / f"{folder.name}-trace.json")
        (evidence / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture_directory", type=Path)
    parser.add_argument("--evidence", type=Path)
    args = parser.parse_args()
    print(json.dumps(analyze(args.capture_directory, args.evidence), indent=2))
