import importlib.util
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import tarfile
import subprocess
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

    def world_pack(self, extra=None, gameid='njupt', revision='a'*40):
        files = {str(path): b'fixture' for path in st.GAME_REQUIRED}
        files[str(st.GAME/'minetest-game.rev')] = (revision+'\n').encode()
        files[str(st.WORLD/'world.mt')] = ('gameid = '+gameid+'\ncreative_mode = false\nenable_damage = true\n').encode()
        files[str(st.WORLD/'map_meta.txt')] = b'mg_name = singlenode\n'
        files.update(extra or {})
        buf=io.BytesIO()
        with tarfile.open(fileobj=buf,mode='w') as tar:
            for name,data in files.items():
                info=tarfile.TarInfo(name);info.size=len(data);tar.addfile(info,io.BytesIO(data))
        path=self.tmp/'world.pack'
        path.write_bytes(subprocess.run(['zstd','-q','-c'],input=buf.getvalue(),check=True,stdout=subprocess.PIPE).stdout)
        return path

    def test_uses_the_authored_game_with_a_pinned_minetest_foundation(self):
        st.safe_world(self.world_pack())
        with self.assertRaisesRegex(ValueError, 'authored njupt'):
            st.safe_world(self.world_pack(gameid='minetest_game'))
        with self.assertRaisesRegex(ValueError, 'foundation'):
            st.safe_world(self.world_pack(revision='main'))

    def test_reads_independent_author_mode_booleans_and_refuses_ambiguous_values(self):
        self.assertEqual(st.safe_world(self.world_pack()), {"creative_mode":False,"enable_damage":True})
        w=str(st.WORLD / "world.mt")
        for value in (b"missing", b"creative_mode = true", b"creative_mode = yes\nenable_damage = true",
                      b"creative_mode = true\ncreative_mode = false\nenable_damage = false"):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError,"explicit boolean"):
                st.safe_world(self.world_pack({w:b"gameid = njupt\n"+value+b"\n"}))
        self.assertEqual(st.safe_world(self.world_pack({w:b"gameid = njupt\ncreative_mode = true\nenable_damage = false\n"})),
                         {"creative_mode":True,"enable_damage":False})

    def test_the_authored_pack_cannot_write_saves_or_install_the_host_bridge(self):
        for file in ('map.sqlite', 'worldmods/studev_bridge/init.lua', 'world.mt/anything'):
            with self.assertRaises(ValueError):
                st.safe_world(self.world_pack({f'luanti/worlds/njupt/{file}':b'fixture'}))
    def test_bridge_is_reproducible(self):
        a,b=self.tmp/"a.pack",self.tmp/"b.pack"
        st.bridge_pack(a);st.bridge_pack(b);self.assertEqual(a.read_bytes(), b.read_bytes())

if __name__ == "__main__": unittest.main()
