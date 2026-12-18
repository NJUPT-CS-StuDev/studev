import importlib.util
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

spec = importlib.util.spec_from_file_location("seal", Path(__file__).with_name("seal-public-site.py"))
seal = importlib.util.module_from_spec(spec)
spec.loader.exec_module(seal)


class PublicArchive(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.site = self.root / "site"
        self.site.mkdir()
        self.manifest = {"version": "v5-r123", "all": ["/data/fact.json"]}
        (self.site / "data").mkdir()
        (self.site / "data/fact.json").write_bytes(b"fact")
        for name in ["index.html", "campus-pointer-v5.json", "edgeone.json"]:
            (self.site / name).write_bytes(b"public")
        self.write()

    def write(self):
        (self.site / "campus-release-v5.json").write_text(json.dumps(self.manifest))

    def test_archive_deterministically_contains_exact_inventory_and_top_level_entries(self):
        first, count = seal.pack(self.site, self.root / "A")
        second, _ = seal.pack(self.site, self.root / "B")
        self.assertEqual(first, second)
        self.assertEqual(count, 5)
        with zipfile.ZipFile(self.root / "A/campus-site.zip") as z:
            self.assertEqual(z.read("site/data/fact.json"), b"fact")
            self.assertIn("site/index.html", z.namelist())
            self.assertNotIn("index.html", z.namelist())
            self.assertTrue(all(name.startswith("site/") for name in z.namelist()))
        self.assertEqual((self.root / "A/SHA256SUMS").read_text(), first + "  campus-site.zip\n")

    def test_refuses_unknown_hidden_output_or_duplicate_paths(self):
        private = self.site / ".edgeone"
        private.mkdir()
        (private / "metadata").write_bytes(b"not public")
        with self.assertRaisesRegex(ValueError, "exactly"):
            seal.pack(self.site, self.root / "A")
        self.assertFalse((self.root / "A").exists())
        for s in ["/../escape", "/.private/member", "/data/fact.json", "/D:/outside", "/data\\name"]:
            with self.subTest(s=s):
                self.manifest["all"] = ["/data/fact.json", s]; self.write()
                with self.assertRaisesRegex(ValueError, "unsafe or duplicate"):
                    seal.pack(self.site, self.root / "B")

    def test_rejects_partial_staging_and_writing_into_upload(self):
        (self.site / "data/fact.json").unlink()
        with self.assertRaisesRegex(ValueError, "exactly"):
            seal.pack(self.site, self.root / "A")
        with self.assertRaisesRegex(ValueError, "outside"):
            seal.pack(self.site, self.site / "A")


if __name__ == "__main__":
    unittest.main()
