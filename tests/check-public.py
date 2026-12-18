"""Offline checks for the public GN630V source distribution."""
import ast
import gzip
import json
from pathlib import Path
import re
import subprocess

root = Path(__file__).resolve().parents[1]
package = root / "package"
ui = package / "alphawrt-ui/root/www/alphawrt"
config = (root / "config/gn630v.config").read_text()
assert "CONFIG_PACKAGE_school-config" not in config
assert not (package / "school-config").exists()
assert re.search(r'CONFIG_VERSION_NUMBER="[0-9]+[.][0-9]+[.][0-9]+-public(-rc[0-9]+)?"', config)
# Internet tags only. Zero indicates an untagged Ethernet handoff.
profiles = json.loads((package / 'luci-app-alphawrt/root/usr/share/alphawrt/isp.json').read_text('utf8'))
by_id = {p['id']: p for p in profiles}
assert len(by_id) == len(profiles)
for proto, vlans in {
    'pppoe': {'unifi': 500, 'maxis': 621, 'maxis-11': 11, 'celcom': 623, 'digi': 629,
              'celcom-101': 101, 'astro': 630, 'viewqwest': 624, 'time': 499,
              'time-ont': 0, 'allo-990': 990},
    'dhcp': {'allo': 0, 'allo-992': 992, 'umobile': 0, 'converge': 10},
}.items():
    for name, vlan in vlans.items():
        p = by_id[name]
        assert (p['proto'], p['vlan']) == (proto, vlan), name
        assert bool(p.get('ethernet_only')) == (vlan == 0), name
        assert bool(p.get('gpon_only')) == (name in ('allo-990', 'allo-992')), name
print('ISP profiles and access types passed')
for path in package.rglob("*"):
    if not path.is_file() or ".cache" in path.parts:
        continue
    raw = path.read_bytes()
    for forbidden in (b"wg_hq", b"school.ota", b"school-root", b"school-mode", b"mynetname.net", b"PRIVATE KEY-----"):
        assert forbidden not in raw, (path, forbidden)
    if path.suffix == ".js":
        subprocess.run(["node", "--check", path], check=True)
    if path.suffix == ".json":
        json.loads(raw)
for path in (root / "tools").glob("*.py"):
    ast.parse(path.read_bytes())
for path in ui.rglob("*.js"):
    for module in re.findall(r"(?:from |import\()'([.][^']+)'", path.read_text("utf8")):
        assert (path.parent / module).is_file(), (path, module)
assert "https://ideaskuching.org/ideasWRT" in (ui / "app.js").read_text("utf8")
size = len(gzip.compress(b"".join(p.read_bytes() for p in sorted(ui.rglob("*")) if p.is_file())))
assert size <= 131072, size
print("Public isolation, syntax, modules and UI budget passed", size)
