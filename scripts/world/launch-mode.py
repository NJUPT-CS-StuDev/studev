"""Private static-page build input, bound to an immutable validated pack, not a wire API."""
import json
from pathlib import Path
import sys
from stage import SHA, lock_file, safe_world

def read_launch_mode(directory):
    pointer = directory / "release.json"
    if not pointer.is_file(): return None  # A local build without world assets cannot launch.
    world = json.loads(pointer.read_bytes())["world"]
    if not isinstance(world, str) or not SHA.fullmatch(world):
        raise ValueError("invalid staged world digest")
    pack = directory / "assets" / world / "world.pack"
    lock_file(pack, world)
    return {"world": world, **safe_world(pack)}

if __name__ == "__main__":
    print(json.dumps(read_launch_mode(Path(sys.argv[1])), separators=(",", ":")))
