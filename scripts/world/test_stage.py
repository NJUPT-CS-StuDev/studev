import importlib.util
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import tarfile
import unittest

spec = importlib.util.spec_from_file_location("world_stage",Path(__file__).with_name("stage.py"))
st = importlib.util.module_from_spec(spec)
spec.loader.exec_module(st)

class StageTests(unittest.TestCase):
    def setUp(self):
        self.d = TemporaryDirectory()
        self.addCleanup(self.d.cleanup)
        self.tmp = Path(self.d.name)

    def test_content_addresses_are_immutable(self):
        assets=self.tmp/"assets"; assets.mkdir()
        src=self.tmp/"input"; src.write_bytes(b"one")
        for name in ("one","two","modified"):
            (self.tmp/name).mkdir()
        st.copy_group(assets, "digest", {"layers/input":src}, self.tmp/"one")
        st.copy_group(assets, "digest", {"layers/input":src}, self.tmp/"two")
        src.write_bytes(b"two")
        with self.assertRaisesRegex(ValueError,"immutable"):
            st.copy_group(assets, "digest", {"layers/input":src}, self.tmp/"modified")
        self.assertEqual((assets/"digest/layers/input").read_bytes(),b"one")

    def test_inclusive_limit_rejected(self):
        p=self.tmp/"payload"
        with p.open("wb") as fh: fh.truncate(st.LIMIT)
        with self.assertRaisesRegex(ValueError,"size"): st.lock_file(p,"0"*64)

    def test_bad_archive_entries_rejected(self):
        for i, (name, typ) in enumerate([("/www/a",tarfile.REGTYPE),("www/../../../escaped",tarfile.REGTYPE),
                ("www/link",tarfile.SYMTYPE),("www/hard",tarfile.LNKTYPE),("www/fifo",tarfile.FIFOTYPE)]):
            archive=self.tmp/f"{i}.tgz"
            with tarfile.open(archive, "w:gz") as tar:
                entry=tarfile.TarInfo(name);entry.type=typ;tar.addfile(entry,io.BytesIO())
            with self.assertRaises(ValueError): st.normal_archive(archive, self.tmp/f"out{i}")
        self.assertFalse((self.tmp/"escaped").exists())

    def test_duplicate_archive_entries_rejected(self):
        archive=self.tmp/"duplicate.tgz"
        with tarfile.open(archive,"w:gz") as tar:
            for _ in range(2): tar.addfile(tarfile.TarInfo("www/file"))
        with self.assertRaisesRegex(ValueError,"member"): st.normal_archive(archive,self.tmp/"stage")

    def test_place_index_and_bridge_are_reproducible(self):
        p=self.tmp/"places";p.write_text(json.dumps({"places":{"仙林/南门":[3,4,5]}}));st.validate_places(p)
        for bad in ([1,None,2], [True,2,3], [1,2,99999]):
            p.write_text(json.dumps({"places":{"a":bad}}))
            with self.assertRaises(ValueError):st.validate_places(p)
        a,b=self.tmp/"a.pack",self.tmp/"b.pack"
        st.bridge_pack(a);st.bridge_pack(b);self.assertEqual(a.read_bytes(), b.read_bytes())

if __name__ == "__main__": unittest.main()
