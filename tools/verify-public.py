"""Check one GN630V public build output folder before handing it to a tester."""
import hashlib
from pathlib import Path
import subprocess
import sys

REQUIRED = {
    "ideaswrt-ui", "luci-app-ideaswrt", "luci-theme-ideaswrt", "ideaswrt-synproxy",
    "rpcd", "uhttpd-mod-ubus", "kmod-mt7915e", "kmod-mt7916-firmware",
    "wpad-mbedtls", "dnsproxy", "odhcpd-ipv6only", "usign", "ca-bundle",
    "jsonfilter", "uclient-fetch", "etherwake", "ddns-scripts",
}


def verify(folder):
    manifests = list(folder.glob("*.manifest"))
    if len(manifests) != 1 or not manifests[0].name.endswith("skyworth_gn630v.manifest"):
        raise SystemExit("Expected a single Skyworth GN630V manifest. Check for stale build files.")
    manifest = manifests[0]
    packages = {line.split()[0] for line in manifest.read_text().splitlines() if line.strip()}
    if "school-config" in packages:
        raise SystemExit("Unexpected school-config package in public image")
    missing = REQUIRED - packages
    if missing:
        raise SystemExit("Missing public packages: " + ", ".join(sorted(missing)))

    prefix = manifest.stem
    factory = folder / (prefix + "-squashfs-tclinux-factory.bin")
    upgrade = folder / (prefix + "-squashfs-sysupgrade.bin")
    recovery = folder / (prefix + "-initramfs-kernel.bin")
    for path in (factory, upgrade, recovery):
        if not path.is_file() or not path.stat().st_size:
            raise SystemExit(f"Missing or empty image: {path.name}")
    checker = Path(__file__).with_name("check_tclinux.py")
    subprocess.run([sys.executable, "-I", str(checker), str(factory)], check=True)
    # Both outputs use the same gn630v-trx recipe. Sysupgrade appends metadata.
    image = factory.read_bytes()
    payload = upgrade.read_bytes()
    if not payload.startswith(image) or len(payload) == len(image):
        raise SystemExit("Sysupgrade payload mismatch or missing metadata")
    if recovery.read_bytes()[:4] != b"\xd0\x0d\xfe\xed":
        raise SystemExit("Missing FIT header in RAM boot image")
    files = (factory, upgrade, recovery, manifest)
    sums = "".join(f"{hashlib.sha256(f.read_bytes()).hexdigest()}  {f.name}\n" for f in files)
    (folder / "SHA256SUMS").write_bytes(sums.encode())
    print("GN630V manifest and image checks passed. Hardware testing still required.")


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
