"""Validate the release public key or repair modes in a staged package copy."""
from pathlib import Path
import base64
import sys

if sys.argv[1] == "--public-key":
    lines = Path(sys.argv[2]).read_text("ascii").splitlines()
    if len(lines) != 2 or not lines[0].startswith("untrusted comment:"):
        raise SystemExit("Invalid usign public key file")
    key = base64.b64decode(lines[1], validate=True)
    if len(key) != 42 or not key.startswith(b"Ed"):
        raise SystemExit("Expected a usign Ed25519 public key")
    sys.exit(0)

root = Path(sys.argv[1])
if root.name != "alphawrt" or not (root / "alphawrt-ui/Makefile").is_file():
    raise SystemExit("Expected staged package/alphawrt")
if (root / "school-config").exists():
    raise SystemExit("Unexpected deployment package")
for script in root.glob("*/root/**/*"):
    if script.is_file() and not script.is_symlink() and script.read_bytes().startswith(b"#!"):
        script.chmod(0o755)
for base in ("htdocs/luci-static", "ucode/template/themes"):
    for variant in ("dark", "light"):
        link = root / "luci-theme-alphawrt" / base / ("alphawrt-" + variant)
        if not link.is_symlink() and link.read_bytes() == b"alphawrt":
            link.unlink()
            link.symlink_to("alphawrt", target_is_directory=True)
        if not link.is_dir():
            raise SystemExit(f"Invalid theme link {link}")
