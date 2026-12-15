#!/usr/bin/env python3
"""Stage verified Luanti and WORLD-001 bytes, writing the stable pointer last."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tarfile
import tempfile
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from arrivals import compile_index

ROOT = Path(__file__).resolve().parents[2]
LIMIT = 25_000_000   # decimal bytes: every deployed file is strictly smaller
MAX_TREE = 512_000_000
SHA = re.compile(r"[0-9a-f]{64}")
REV = re.compile(r"[0-9a-f]{40}")
GAME = PurePosixPath("luanti/games/njupt")
WORLD = PurePosixPath("luanti/worlds/njupt")
SEED_FILES = {WORLD / "world.mt", WORLD / "map_meta.txt"}
GAME_REQUIRED = {GAME / name for name in (
    "game.conf", "LICENSE.txt", "minetest-game.rev", "mods/default/init.lua",
    "mods/campus/init.lua", "mods/campus/campus.json", "mods/campus/campus.bin",
)}

def fail(msg):
    raise ValueError(msg)

def digest(path):
    with path.open("rb") as fh: return hashlib.file_digest(fh, "sha256").hexdigest()

def safe(raw):
    path = PurePosixPath(raw)
    if not raw or path.is_absolute() or ".." in path.parts or "\\" in raw or ":" in raw or "\x00" in raw:
        fail("unsafe archive/manifest path")
    return path

def normal_archive(tgz, dest):
    total = 0; seen = set()
    with tarfile.open(tgz, "r:gz") as tar:
        for entry in tar:
            path = safe(entry.name); out = dest / path
            if not path.parts or path.parts[0] != "www": fail("unexpected archive root")
            if entry.isdir(): continue
            if not entry.isfile() or entry.size >= LIMIT or path in seen: fail("invalid archive member")
            seen.add(path); total += entry.size
            if total > MAX_TREE: fail("oversized archive")
            out.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(entry) as src, out.open("xb") as dst: shutil.copyfileobj(src, dst)
    return dest / "www"

def lock_file(path, expected):
    if not SHA.fullmatch(expected) or path.stat().st_size >= LIMIT or digest(path) != expected:
        fail(f"wrong checksum or size for {path.name}")

def engine_files(www, rev):
    m = json.loads((www / "engine-release.json").read_text())
    if m.get("schema") != 1 or m.get("source") != rev or m.get("directory") != rev:
        fail("engine release differs from world.rev")
    files = {}
    for item in m["files"]:
        rel = safe(item["path"]); path = www / rel
        if len(rel.parts) < 2 or rel.parts[0] != rev:
            # Stock homepage/favicons are not used by the embedding.
            if len(rel.parts) == 1: continue
            fail("unexpected engine subdirectory")
        if (path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(www.resolve())
                or item["bytes"] != path.stat().st_size): fail("unexpected engine file")
        lock_file(path, item["sha256"])
        key = str(PurePosixPath(*rel.parts[1:]))
        if key in files: fail("duplicate engine entry")
        files[key] = path
    if not {"launcher.js","luanti.js","luanti.wasm","worker.js","volworker.js","lockworker.js","packs/base.pack","packs/certs.pack"} <= files.keys():
        fail("missing engine runtime files")
    with files["luanti.wasm"].open("rb") as wasm:
        if wasm.read(8) != b"\0asm\1\0\0\0": fail("invalid WebAssembly module")
    return files

def bridge_pack(path, spawn=None):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.USTAR_FORMAT) as tar:
        files={f.name:f.read_bytes() for f in (Path(__file__).parent / "bridge").iterdir()}
        files["spawn.json"]=(json.dumps(spawn,separators=(",",":"))+"\n").encode()
        for name, raw in sorted(files.items()):
            info = tarfile.TarInfo("luanti/worlds/njupt/worldmods/studev_bridge/" + name)
            info.size = len(raw); info.mode = 0o644; info.mtime = 0
            tar.addfile(info, io.BytesIO(raw))
    with path.open("xb") as out: subprocess.run(["zstd","-q","-19","-c"],input=buf.getvalue(),stdout=out,check=True)

def copy_group(assets, key, files, tmp):
    staged = tmp / key; staged.mkdir()
    for name, source in files.items():
        out = staged / name; out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, out)
    target = assets / key
    if target.exists():
        existing = {p.relative_to(target).as_posix() for p in target.rglob('*') if not p.is_dir()}
        if existing != set(files) or any(digest(target / f) != digest(staged / f) for f in files):
            fail("immutable destination has different bytes")
    else:
        staged.rename(target)

def safe_world(pack):
    # The volume is durable. Updating authored mods must never replace player saves,
    # generated map blocks, or persistence settings in it. Check without extracting.
    with subprocess.Popen(["zstd","-qd","-c",str(pack)],stdout=subprocess.PIPE) as proc:
        names = set(); total = 0; metadata = {}
        try:
            with tarfile.open(fileobj=proc.stdout,mode="r|") as tar:
                for e in tar:
                    p = safe(e.name)
                    if (not p.parts or p.parts[0] != "luanti" or (not e.isfile() and not e.isdir())
                        or p.name.endswith((".sqlite",".sqlite3",".sqlite-wal",".sqlite-shm"))
                        or (len(p.parts)>1 and p.parts[1] not in ("worlds","games"))
                        or (len(p.parts)>2 and p.parts[2]!="njupt")
                        or (len(p.parts)>3 and p.parts[1]=="worlds" and (p not in SEED_FILES or not e.isfile()))):
                        fail("world pack contains unexpected or mutable player data")
                    if e.isfile():
                        if p in names: fail("duplicate world file")
                        names.add(p); total += e.size
                        if total > MAX_TREE or len(names) > 32_768: fail("oversized world seed")
                        if p in SEED_FILES or p == GAME / "minetest-game.rev":
                            if e.size > 64_000: fail("unexpected world seed metadata")
                            metadata[p] = tar.extractfile(e).read().decode("utf-8")
            # Drain the final zero padding so zstd can finish its checksum and exit normally.
            while proc.stdout.read(65536): pass
        finally: proc.stdout.close()
        if proc.wait() != 0: fail("invalid Zstandard world pack")
        if not GAME_REQUIRED <= names or not REV.fullmatch(metadata.get(GAME / "minetest-game.rev", "").strip()):
            fail("pinned Minetest Game foundation and authored NJUPT mod required")
        def values(path, key):
            return re.findall(rf"^[ \t]*{key}[ \t]*=[ \t]*([^\r\n]*?)[ \t]*$", metadata.get(path, ""), re.MULTILINE)
        if values(WORLD / "world.mt", "gameid") != ["njupt"]:
            fail("world.mt must select the authored njupt game")
        if values(WORLD / "map_meta.txt", "mg_name") != ["singlenode"]:
            fail("NJUPT requires the authored singlenode world")

        # Direct --go skips the menu that copies these two world preferences into
        # global settings. Preserve only canonical producer booleans, never arbitrary config.
        mode = {}
        for key in ("creative_mode", "enable_damage"):
            values_here = values(WORLD / "world.mt", key)
            if values_here not in (["true"], ["false"]): fail(f"world.mt requires one explicit boolean for {key}")
            mode[key] = values_here == ["true"]
        return mode

def stage(args):
    rev = args.rev.read_text().strip()
    if not REV.fullmatch(rev): fail("world.rev must contain one full lower-case commit SHA")
    lock_file(args.world, args.world_sha256); lock_file(args.places,args.places_sha256)
    safe_world(args.world)
    index, spawn = compile_index(json.loads(args.places.read_bytes()), args.world, args.world_sha256, args.places_sha256, with_spawn=True)
    args.out.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".world-assets-",dir=args.out.parent) as build:
        tmp = Path(build)
        if args.archive:
            if not SHA.fullmatch(args.archive_sha256 or "") or digest(args.archive)!=args.archive_sha256:
                fail("engine archive checksum differs from release")
            www = normal_archive(args.archive,tmp)
        else: www = args.www
        files = engine_files(www, rev)
        bridge = tmp / "bridge.pack"; bridge_pack(bridge,spawn); key = digest(bridge)
        # The runtime reads the derived voxel table; do not address those new bytes with the source SHA.
        arrivals = tmp / "arrivals.json"
        arrivals.write_bytes((json.dumps(index,ensure_ascii=False,sort_keys=True,separators=(",",":"))+"\n").encode("utf-8"))
        if arrivals.stat().st_size >= LIMIT: fail("oversized derived arrival table")
        arrivals_key = digest(arrivals)
        release = {"schema":1,"engine":rev,"world":args.world_sha256,"places":arrivals_key,"bridge":key}
        assets = args.out/"assets"; assets.mkdir(exist_ok=True)
        for group, items in [(rev,files),(args.world_sha256,{"world.pack":args.world}),
                             (arrivals_key,{"places.json":arrivals}),(key,{"bridge.pack":bridge})]:
            copy_group(assets,group,items,tmp)
        pointer = tmp / "release.json"; pointer.write_text(json.dumps(release,separators=(",",":"))+"\n")
        os.replace(pointer,args.out / pointer.name)
    return release

def main():
    p=argparse.ArgumentParser(description=__doc__); group=p.add_mutually_exclusive_group(required=True)
    group.add_argument("--www",type=Path,help="extracted release www directory")
    group.add_argument("--archive",type=Path,help="official luanti-wasm-www-<version>.tar.gz")
    p.add_argument("--archive-sha256",help="required with --archive")
    for name in ("world","places"):
        p.add_argument("--"+name,type=Path,required=True)
        p.add_argument("--"+name+"-sha256",required=True)
    p.add_argument("--rev",type=Path,default=ROOT / "world.rev")
    p.add_argument("--out",type=Path,default=ROOT / "web/public/world")
    print(json.dumps(stage(p.parse_args()),sort_keys=True))
if __name__ == "__main__": main()
