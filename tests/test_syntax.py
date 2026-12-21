"""Syntax checks for every tracked script: Python compiles, shell parses, JS parses, patches valid."""
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
IGNORED = {".git", ".cache", "openwrt", ".pytest_cache", "node_modules", "dist"}
FILES = [
    str(f.relative_to(ROOT))
    for f in ROOT.rglob("*")
    if f.is_file() and not set(f.relative_to(ROOT).parts).intersection(IGNORED)
]


def _find_shell():
    cands = []
    for name in ("bash", "sh"):
        found = shutil.which(name)
        if found:
            cands.append(found)
    git = shutil.which("git")
    if git:
        git_root = Path(git).resolve().parent.parent
        for rel in ("bin/sh.exe", "usr/bin/sh.exe", "bin/bash.exe", "usr/bin/bash.exe"):
            cand = git_root / rel
            if cand.is_file():
                cands.append(str(cand))
    for cand in cands:
        try:
            r = subprocess.run([cand, "-c", "true"], capture_output=True, timeout=5)
            if r.returncode == 0:
                return cand
        except OSError:
            continue
    return None


SHELL = _find_shell()


def tracked(*suffixes):
    return sorted(f for f in FILES if f.endswith(suffixes) and (ROOT / f).is_file())


def shebang_shell_scripts():
    out = []
    for f in FILES:
        if f.endswith(".sh") or not f.startswith("package"):
            continue
        p = ROOT / f
        try:
            first = p.read_bytes().splitlines()[0]
        except IndexError:
            continue
        if first.startswith((b"#!/bin/sh", b"#!/bin/ash")):
            out.append(f)
    return sorted(out)


def patch_files():
    out = []
    for folder in ("patches", "kernel-patches"):
        d = ROOT / folder
        if d.is_dir():
            out.extend(str(p.relative_to(ROOT)) for p in sorted(d.glob("*.patch")))
    return out


@pytest.mark.parametrize("path", tracked(".py"))
def test_python_compiles(path):
    compile((ROOT / path).read_bytes(), path, "exec")


@pytest.mark.skipif(not SHELL, reason="POSIX shell not installed")
@pytest.mark.parametrize("path", tracked(".sh") + shebang_shell_scripts())
def test_shell_parses(path):
    r = subprocess.run([SHELL, "-n", path], cwd=ROOT, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


@pytest.mark.skipif(not shutil.which("node"), reason="node not installed")
@pytest.mark.parametrize("path", tracked(".js"))
def test_js_parses(path):
    r = subprocess.run(["node", "--check", path], cwd=ROOT, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


@pytest.mark.parametrize("path", patch_files())
def test_patch_format(path):
    raw = (ROOT / path).read_bytes()
    assert b"\r\n" not in raw, f"{path} has CRLF line endings"
    text = raw.decode("utf-8")
    assert "Subject: " in text and ("diff --git " in text or "--- a/" in text), f"{path} malformed"


@pytest.mark.skipif(not SHELL, reason="POSIX shell not installed")
@pytest.mark.parametrize(
    ("off_time", "on_time", "days", "expected"),
    [
        ("23:00", "06:00", "*", "*"),
        ("23:00", "06:00", "1,2,3,4,5", "2,3,4,5,6"),
        ("23:30", "06:30", "5,6", "0,6"),
        ("23:00", "06:00", "0,6,7", "0,1"),
        ("22:00", "07:00", "7", "1"),
        ("08:00", "17:00", "1,2,3,4,5", "1,2,3,4,5"),
        ("09:00", "12:00", "7,3,0", "0,3"),
        ("23:30", "23:15", "6", "0"),
        ("23:00", "06:00", "0,1,2,3,4,5,6", "0,1,2,3,4,5,6"),
    ],
)
def test_wifi_sched_shift_days(off_time, on_time, days, expected):
    script = ROOT / "package/alphawrt-ui/root/usr/libexec/alphawrt-ui/wifi-sched"
    r = subprocess.run(
        [SHELL, str(script), "shift-days", off_time, on_time, days],
        cwd=ROOT,
        capture_output=True,
        text=True,
        env={**os.environ, "MSYS": "noglob"},
    )
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == expected


@pytest.mark.skipif(not SHELL, reason="POSIX shell not installed")
def test_ideas_tools_list_methods():
    script = ROOT / "package/alphawrt-ui/root/usr/libexec/rpcd/ideas.tools"
    r = subprocess.run([SHELL, str(script), "list"], cwd=ROOT, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    methods = json.loads(r.stdout)
    for name in (
        "telemetry",
        "traffic",
        "connections",
        "routes",
        "traffic_history",
        "ping",
        "traceroute",
        "nslookup",
        "syslog",
        "wifi_schedule_get",
        "wifi_schedule_set",
    ):
        assert name in methods, f"missing rpcd method {name}"


def test_stability_config_and_respawn():
    cfg = (ROOT / "config/gn630v.config").read_text("utf-8")
    assert "CONFIG_PACKAGE_etherwake=y" in cfg
    assert "CONFIG_PACKAGE_ddns-scripts=y" in cfg
    assert "CONFIG_PACKAGE_alphawrt-pihole=y" not in cfg

    build_sh = (ROOT / "build.sh").read_text("utf-8")
    assert "etherwake" in build_sh
    assert "ddns-scripts" in build_sh
    assert "procd_set_param respawn 3600 5 0" in build_sh

    for init_rel in (
        "package/luci-app-alphawrt/root/etc/init.d/alphawrt-linemon",
        "package/luci-app-alphawrt/root/etc/init.d/alphawrt-chanheal",
    ):
        text = (ROOT / init_rel).read_text("utf-8")
        assert "procd_set_param respawn 3600 5 0" in text

    linemon = (ROOT / "package/luci-app-alphawrt/root/usr/sbin/alphawrt-linemon").read_text("utf-8")
    assert "n % 900" not in linemon
    assert "n % 21600" in linemon
    assert "TRAF=$D/traf.hist" in linemon
    assert "1440" in linemon
