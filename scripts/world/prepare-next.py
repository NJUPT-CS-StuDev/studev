"""Stage only the reviewed World Three artifact; never re-pin or deploy it."""
from __future__ import annotations

import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import re
import shutil
import tarfile
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler

RECEIPT = Path("world-next.release.json")
TARGET = Path("public/world/next/assets")
DIGEST = re.compile(r"[a-f0-9]{64}")
ARCHIVE = re.compile(r"https://github\.com/hicancan/njupt-map/releases/download/world-three-pilot-v[0-9.]+/world-three-pilot\.tar\.gz")
ASSET = re.compile(r"(?:[a-z0-9_-]+/)*[a-z0-9_-]+\.(?:json|glb)", re.I)
BASIS = {"basis/basis_transcoder.js", "basis/basis_transcoder.wasm"}
MAX_STATIC = 24_000_000


class ReleaseRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        url = urlsplit(newurl)
        if (url.scheme != "https" or url.netloc not in {
            "release-assets.githubusercontent.com", "objects.githubusercontent.com",
        } or url.fragment):
            raise ValueError("unexpected world preview release redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def stage(blob, lock, target):
    if len(blob) != lock["bytes"] or hashlib.sha256(blob).hexdigest() != lock["sha256"]:
        raise ValueError("world preview archive differs from the review receipt")
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".preview-", dir=target.parent) as scratch:
        work = Path(scratch)
        inventory = {}
        static_bytes = 0
        with tarfile.open(fileobj=BytesIO(blob), mode="r|gz") as tf:
            for entry in tf:
                if entry.isdir():
                    continue
                name = entry.name.removeprefix("./")
                if (not entry.isfile() or (not ASSET.fullmatch(name) and name not in BASIS) or name in inventory):
                    raise ValueError("unexpected entry in the world preview")
                static_bytes += entry.size
                if entry.size <= 0 or static_bytes > MAX_STATIC or len(inventory) >= 512:
                    raise ValueError("world preview exceeds the static budget")
                data = tf.extractfile(entry).read()
                path = work / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)
                inventory[name] = (len(data), hashlib.sha256(data).hexdigest())

        manifest = json.loads((work / "manifest.json").read_bytes())
        if (manifest["ground_source"] != lock["source"] or set(manifest["cameras"]) != {"W1", "P4"}):
            raise ValueError("world preview source or camera inventory differs from the receipt")
        allowed = {"manifest.json", *BASIS}
        optional = [manifest["lightingActors"]] if "lightingActors" in manifest else []
        for record in [manifest["context"], *manifest["models"], *manifest["chunks"], *optional]:
            name = record["file"]
            if name in allowed or inventory.get(name) != (record["bytes"], record["sha256"]):
                raise ValueError("world preview contents do not match its manifest")
            allowed.add(name)
        if set(inventory) != allowed:
            raise ValueError("world preview contains unlisted assets")
        # Both paths are sibling staging trees, never the existing voxel path.
        if target.exists():
            shutil.rmtree(target)
        work.replace(target)
    print(f"World Three: staged {len(inventory)} verified files ({static_bytes} raw bytes)")


def main():
    lock = json.loads(RECEIPT.read_bytes())
    if (lock.get("schema") != 1 or not ARCHIVE.fullmatch(lock["url"]) or
        not DIGEST.fullmatch(lock["sha256"]) or not re.fullmatch(r"[a-f0-9]{40}", lock["source"])
        or not 0 < lock["bytes"] <= MAX_STATIC):
        raise ValueError("invalid world preview pin")
    local = os.environ.get("WORLD_NEXT_ARCHIVE")
    if local:
        with Path(local).open("rb") as fp:
            blob = fp.read(lock["bytes"] + 1)
    else:
        # Prepared and attached by the release owner before merging the preview.
        with build_opener(ReleaseRedirects()).open(lock["url"], timeout=40) as response:
            blob = response.read(lock["bytes"] + 1)
    stage(blob, lock, TARGET)


if __name__ == "__main__":
    main()
