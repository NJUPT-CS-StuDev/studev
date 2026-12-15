"""Pack and exercise the native CLI and MCP executable on its target host."""
import json
import platform
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[2]
version = json.loads((root / "product.json").read_text(encoding="utf-8"))["version"]
system = {"win32": "windows", "linux": "linux", "darwin": "macos"}[sys.platform]
arch = {"amd64": "x64", "x86_64": "x64", "aarch64": "arm64", "arm64": "arm64"}[platform.machine().lower()]
windows = system == "windows"
binary = "studev.exe" if windows else "studev"
target = root / "cli" / "target"
base = target / f"studev-{version}-cli-{system}-{arch}"

with tempfile.TemporaryDirectory() as directory:
    build = Path(directory) / "package"
    build.mkdir()
    for file in (target / "release" / binary, root / "cli" / "README.md", root / "LICENSE"):
        shutil.copy2(file, build / file.name)
    archive = shutil.make_archive(str(base), "zip" if windows else "gztar", root_dir=build)
    unpacked = Path(directory) / "installed"
    shutil.unpack_archive(archive, unpacked)
    subprocess.run([sys.executable, root / "cli" / "tests" / "mcp_smoke.py", unpacked / binary],
                   check=True, timeout=90)
    print(archive)
