"""Install only the two original QA poses after the rebuilt assets match."""
import argparse
from hashlib import sha256
import json
from pathlib import Path

p = argparse.ArgumentParser(description=__doc__)
p.add_argument("staged", type=Path)
p.add_argument("private_canonical_manifest", type=Path)
a = p.parse_args()
lock = a.private_canonical_manifest.read_bytes()
assert sha256(lock).hexdigest() == "d26465782547a9862c30a02d4bd8611c9631928a58fba2739ec07afa35bdf66d"
f = a.staged / "manifest.json"
assert f.resolve().parent == a.staged.resolve()
expected, actual = json.loads(lock), json.loads(f.read_bytes())
assert set(expected) == set(actual)
assert all(expected["cameras"][k] == v for k,v in actual["cameras"].items())
assert set(expected["cameras"]) - set(actual["cameras"]) in ({"west-profile", "walk-stair"}, set())
assert len(expected["models"]) == len(actual["models"])
for built, planned in zip(actual["models"],expected["models"],strict=True):
    assert set(built["cameras"]) <= set(planned["cameras"])
    assert built == dict(planned,cameras=built["cameras"])
for k,v in actual.items():
    if k not in {"models","cameras"}:
        assert expected[k] == v, k


def refs(value):
    if isinstance(value,dict):
        if {"file","sha256"} <= value.keys():
            yield value
        for child in value.values():
            yield from refs(child)
    elif isinstance(value,list):
        for child in value:
            yield from refs(child)


all_assets = list(refs(expected))
assert len(all_assets) == 23
for row in all_assets:
    file = (a.staged / row["file"]).resolve()
    assert file.is_relative_to(a.staged.resolve())
    assert sha256(file.read_bytes()).hexdigest() == row["sha256"], row["file"]
for name,digest in {
    "basis_transcoder.js":"8478b5b6d6b74e7d3082b89f6417321d8d1dc0307f2b30d4484bb11b441696a1",
    "basis_transcoder.wasm":"6cf17dc889352c42e9acf8897107978d127005fe3386c36a0e3845e27967630a",
}.items():
    file = (a.staged / "basis" / name).resolve()
    assert file.is_relative_to(a.staged.resolve())
    assert sha256(file.read_bytes()).hexdigest() == digest, name
f.write_bytes(lock)
print(f"Frozen manifest and {len(all_assets)} rebuilt scene assets plus two Basis decoders verified.")
