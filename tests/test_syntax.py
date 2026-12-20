"""Syntax checks for every tracked script: Python compiles, shell parses, JS parses, patches valid."""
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
    for name in ("bash", "sh"):
        found = shutil.which(name)
        if found:
            return found
    git = shutil.which("git")
    if git:
        git_root = Path(git).resolve().parent.parent
        for rel in ("bin/bash.exe", "usr/bin/bash.exe", "bin/sh.exe"):
            cand = git_root / rel
            if cand.is_file():
                return str(cand)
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
