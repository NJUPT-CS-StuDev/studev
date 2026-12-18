"""Seal only the already-validated public tree before invoking the provider CLI."""
import argparse
import hashlib
import json
import os
import re
import shutil
import stat
import zipfile
from pathlib import Path


def pack(site: Path, output: Path) -> tuple[str, int]:
    site_root, output_root = site.resolve(), output.resolve()
    if site.is_symlink() or not site.is_dir() or site_root.is_relative_to(output_root) or output_root.is_relative_to(site_root):
        raise ValueError("archive must be outside the publication tree")
    release = site / "campus-release-v5.json"
    if release.is_symlink() or not release.is_file():
        raise ValueError("no regular public manifest")
    manifest = json.loads(release.read_bytes())
    paths = manifest["all"]
    if not isinstance(paths, list) or not paths or not re.fullmatch(r"v5-r[0-9]+", manifest["version"]):
        raise ValueError("invalid public manifest")
    expected = {"index.html", "edgeone.json", "campus-release-v5.json", "campus-pointer-v5.json"}
    for name in paths:
        if (not isinstance(name, str) or not name.startswith("/") or "\\" in name or ":" in name
                or any(not part or part.startswith(".") for part in name[1:].split("/"))
                or name[1:] in expected):
            raise ValueError("unsafe or duplicate public member")
        expected.add(name[1:])
    actual = set()
    for root, dirs, files in os.walk(site, followlinks=False):
        for name in dirs + files:
            p = Path(root) / name
            if p.is_symlink() or not (p.is_dir() or p.is_file()) or not p.resolve().is_relative_to(site_root):
                raise ValueError("non-regular public tree")
        actual.update((Path(root) / name).relative_to(site).as_posix() for name in files)
    if actual != expected:
        raise ValueError("public tree is not exactly its inventory")
    output.mkdir(parents=True, exist_ok=False)
    archive = output / "campus-site.zip"
    with zipfile.ZipFile(archive, "x", zipfile.ZIP_DEFLATED, compresslevel=3) as z:
        for name in sorted(expected):
            info = zipfile.ZipInfo("site/" + name, date_time=(2000, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | 0o644) << 16
            with (site / name).open("rb") as src, z.open(info, "w") as dst:
                shutil.copyfileobj(src, dst, length=1024 * 1024)
    with zipfile.ZipFile(archive) as z:
        if z.namelist() != ["site/" + name for name in sorted(expected)] or z.testzip() is not None:
            raise ValueError("invalid sealed archive")
    with archive.open("rb") as f:
        sha = hashlib.file_digest(f, "sha256").hexdigest()
    (output / "SHA256SUMS").write_text(f"{sha}  campus-site.zip\n", encoding="ascii")
    return sha, len(expected)


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("site", type=Path)
    args.add_argument("output", type=Path)
    a = args.parse_args()
    digest, files = pack(a.site, a.output)
    print(f"Sealed public site: {files} files; archive SHA256 {digest}")
