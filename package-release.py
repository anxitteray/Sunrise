"""Build install and source ZIPs without node_modules; source includes full local git history."""
from pathlib import Path
import hashlib
import json
import subprocess
import zipfile

root = Path(__file__).resolve().parent
out = root / "artifacts"
out.mkdir(exist_ok=True)
manifest = json.loads((root / "manifest.json").read_text())
version = manifest["version"]
plugin_id = manifest["id"]
install = out / f"{plugin_id}-{version}-install.zip"
with zipfile.ZipFile(install, "w", zipfile.ZIP_DEFLATED) as archive:
    for name in ["main.js", "styles.css", "manifest.json", "NOTICE.txt"]:
        archive.write(root / name, f"{plugin_id}/{name}")
source = out / f"{plugin_id}-{version}-source.zip"
tracked = subprocess.check_output(["git", "ls-files", "-z"], cwd=root).decode().split("\0")
with zipfile.ZipFile(source, "w", zipfile.ZIP_DEFLATED) as archive:
    for name in [*filter(None, tracked), "main.js"]:
        archive.write(root / name, f"{plugin_id}-source/{name}")
    report = out / f"SUNRISE-{version}-VALIDATION.md"
    if report.is_file():
        archive.write(report, f"{plugin_id}-source/{report.name}")
    for path in sorted((root / ".git").rglob("*")):
        if path.is_file():
            archive.write(path, f"{plugin_id}-source/{path.relative_to(root)}")
for path in [install, source]:
    print(f"{path.name}  {path.stat().st_size} bytes  sha256:{hashlib.sha256(path.read_bytes()).hexdigest()}")
