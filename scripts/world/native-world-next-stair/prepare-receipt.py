"""Add per-resource accounting fields to a local, exact P17 smoke copy."""
import argparse
import hashlib
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("runtime_smoke", type=Path)
parser.add_argument("local_copy", type=Path)
args = parser.parse_args()
original = args.runtime_smoke.read_bytes()
expected = "00d4453e41c1b710411495edab834589f404bfcd3c99e540e4aae24d06bd48d8"
if hashlib.sha256(original).hexdigest() != expected:
    raise SystemExit("Unexpected runtime smoke revision; review before changing the local harness")
script = original.decode()
before = "return {marks,required,near:tally(near),motion:tally(motion),backend:root.dataset.backend,"
after = """const resources = timings.map(e => {
          const u = new URL(e.name);
          return { path:u.pathname+u.search, status:e.responseStatus, start:e.startTime,
            end:e.responseEnd, encoded:e.encodedBodySize, decoded:e.decodedBodySize, transfer:e.transferSize };
        });
        return {marks,required,resources,near:tally(near),motion:tally(motion),backend:root.dataset.backend,"""
assert script.count(before) == 1
args.local_copy.write_text(script.replace(before, after, 1))
