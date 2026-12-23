"""Syntax checks for every tracked script: Python compiles, shell parses, JS parses, patches valid."""
import json
import os
import shutil
import subprocess
import tempfile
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
    git = shutil.which("git")
    if os.name == "nt" and git:
        git_root = Path(git).resolve().parent.parent
        for rel in ("bin/sh.exe", "usr/bin/sh.exe", "bin/bash.exe", "usr/bin/bash.exe"):
            cand = git_root / rel
            if cand.is_file():
                cands.append(str(cand))
    for name in ("sh", "bash"):
        found = shutil.which(name)
        if found and found not in cands:
            cands.append(found)
    probe = str(ROOT / "build.sh")
    for cand in cands:
        try:
            r = subprocess.run([cand, "-c", 'test -f "$1"', "_", probe], capture_output=True, timeout=5)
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
    script = ROOT / "package/ideaswrt-ui/root/usr/libexec/ideaswrt-ui/wifi-sched"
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
    script = ROOT / "package/ideaswrt-ui/root/usr/libexec/rpcd/ideas.tools"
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
    assert "CONFIG_PACKAGE_ideaswrt-pihole=y" not in cfg

    build_sh = (ROOT / "build.sh").read_text("utf-8")
    assert "etherwake" in build_sh
    assert "ddns-scripts" in build_sh
    assert "procd_set_param respawn 3600 5 0" in build_sh

    for init_rel in (
        "package/luci-app-ideaswrt/root/etc/init.d/ideaswrt-linemon",
        "package/luci-app-ideaswrt/root/etc/init.d/ideaswrt-chanheal",
    ):
        text = (ROOT / init_rel).read_text("utf-8")
        assert "procd_set_param respawn 3600 5 0" in text

    linemon = (ROOT / "package/luci-app-ideaswrt/root/usr/sbin/ideaswrt-linemon").read_text("utf-8")
    assert "n % 900" not in linemon
    assert "n % 21600" in linemon
    assert "TRAF=$D/traf.hist" in linemon
    assert "1440" in linemon


def _write_mock_uci(path, store_path):
    """Create a tiny file-backed mock uci executable usable from POSIX sh."""
    path.write_text(
        f"""#!/bin/sh
STORE="{store_path.as_posix()}"
[ "$1" = "-q" ] && shift
cmd="$1"; shift
case "$cmd" in
get)
	key="$1"
	awk -F= -v k="$key" '$1 == k {{ print substr($0, length(k) + 2); found = 1; exit }} END {{ exit(found ? 0 : 1) }}' "$STORE" 2>/dev/null
	;;
set)
	kv="$1"
	key="${{kv%%=*}}"
	val="${{kv#*=}}"
	awk -F= -v k="$key" '$1 != k' "$STORE" > "$STORE.t" 2>/dev/null || : > "$STORE.t"
	printf '%s=%s\\n' "$key" "$val" >> "$STORE.t"
	mv "$STORE.t" "$STORE"
	;;
commit)
	printf 'commit:%s\\n' "$1" >> "$STORE.commits"
	;;
show)
	pkg="$1"
	awk -F= -v p="$pkg." 'index($0, p) == 1 {{ print $0 }}' "$STORE" 2>/dev/null
	;;
esac
""",
        encoding="utf-8",
        newline="\n",
    )
    path.chmod(0o755)


def _read_store(store_path):
    out = {}
    for line in store_path.read_text("utf-8").splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            out[k] = v
    return out


@pytest.mark.skipif(not SHELL, reason="POSIX shell not installed")
def test_ideaswrt_defaults_fresh_and_upgrade():
    script = ROOT / "package/luci-app-ideaswrt/root/etc/uci-defaults/97_ideaswrt_defaults"
    assert b"\r\n" not in script.read_bytes(), "97_ideaswrt_defaults has CRLF"

    def run_case(initial_kv, banner_text=None):
        with tempfile.TemporaryDirectory() as td:
            td_p = Path(td)
            store = td_p / "uci.store"
            store.write_text(
                "".join(f"{k}={v}\n" for k, v in initial_kv.items()),
                encoding="utf-8",
                newline="\n",
            )
            mock_uci = td_p / "uci"
            _write_mock_uci(mock_uci, store)
            banner = td_p / "banner"
            if banner_text is not None:
                banner.write_text(banner_text, encoding="utf-8", newline="\n")
            env = {
                **os.environ,
                "MSYS": "noglob",
                "DEFAULTS_UCI": mock_uci.as_posix(),
                "DEFAULTS_BANNER": banner.as_posix(),
            }
            r = subprocess.run([SHELL, str(script)], cwd=ROOT, capture_output=True, text=True, env=env)
            assert r.returncode == 0, r.stderr
            return _read_store(store), (banner.read_text("utf-8") if banner.exists() else None)

    # 1. Fresh boot with stock 192.168.1.1 & UTC -> 192.168.50.1 + Asia/Kuala_Lumpur + banner updated
    got, bnr = run_case(
        {
            "ideaswrt.setup.done": "0",
            "network.lan.proto": "static",
            "network.lan.ipaddr": "192.168.1.1",
            "system.@system[0].timezone": "UTC",
        },
        banner_text=" web interface: http://192.168.1.1\n",
    )
    assert got["network.lan.ipaddr"] == "192.168.50.1"
    assert got["network.lan.netmask"] == "255.255.255.0"
    assert got["system.@system[0].zonename"] == "Asia/Kuala_Lumpur"
    assert got["system.@system[0].timezone"] == "<+08>-8"
    assert "http://192.168.50.1" in bnr

    # 2. Fresh boot with unset ipaddr & unset timezone -> defaults applied
    got, _ = run_case({"ideaswrt.setup.done": "0", "network.lan.proto": "static"})
    assert got["network.lan.ipaddr"] == "192.168.50.1"
    assert got["system.@system[0].zonename"] == "Asia/Kuala_Lumpur"

    # 3. Sysupgrade with setup.done=1 preserves existing 192.168.1.1
    got, _ = run_case(
        {
            "ideaswrt.setup.done": "1",
            "network.lan.proto": "static",
            "network.lan.ipaddr": "192.168.1.1",
            "system.@system[0].zonename": "Asia/Singapore",
            "system.@system[0].timezone": "<+08>-8",
        }
    )
    assert got["network.lan.ipaddr"] == "192.168.1.1"
    assert got["system.@system[0].zonename"] == "Asia/Singapore"

    # 4. Custom LAN IP & custom timezone preserved even when done=0
    got, _ = run_case(
        {
            "ideaswrt.setup.done": "0",
            "network.lan.proto": "static",
            "network.lan.ipaddr": "10.20.30.1",
            "system.@system[0].timezone": "EST5EDT",
        }
    )
    assert got["network.lan.ipaddr"] == "10.20.30.1"
    assert got["system.@system[0].timezone"] == "EST5EDT"

    # 5. DHCP AP mode untouched
    got, _ = run_case({"ideaswrt.setup.done": "0", "network.lan.proto": "dhcp"})
    assert "network.lan.ipaddr" not in got


@pytest.mark.skipif(not SHELL, reason="POSIX shell not installed")
@pytest.mark.parametrize(
    ("uci_kv", "wired_up", "ip_addrs", "ifstatus_json", "dark", "st", "wan_up", "l3", "exp_mode", "exp_pon", "exp_los", "exp_net"),
    [
        # AP Mode (explicit Static-IP AP) plugged with static IP -> PON/LOS off, NET solid on
        (
            {"ideaswrt.setup.mode": "ap", "network.lan.proto": "static", "network.lan_mgmt.ipaddr": "192.168.50.254", "dhcp.lan.ignore": "1"},
            True, ["192.168.0.2/24", "192.168.50.254/24"], "{}", "1", "0", "false", "",
            "ap", ("none", "0"), ("none", "0"), ("none", "1"),
        ),
        # AP Mode (explicit Static-IP AP) unplugged (Wi-Fi keeps br-lan carrier=1, but lan1..4=0) -> NET off!
        (
            {"ideaswrt.setup.mode": "ap", "network.lan.proto": "static", "network.lan_mgmt.ipaddr": "192.168.50.254", "dhcp.lan.ignore": "1"},
            False, ["192.168.0.2/24", "192.168.50.254/24"], "{}", "1", "0", "false", "",
            "ap", ("none", "0"), ("none", "0"), ("none", "0"),
        ),
        # AP Mode (DHCP AP) unplugged with lan_mgmt fallback IP -> PON/LOS/NET all off
        (
            {"network.lan.proto": "dhcp", "network.lan_mgmt.ipaddr": "192.168.50.254", "dhcp.lan.ignore": "1"},
            False, ["192.168.50.254/24"], '{"up":false}', "1", "0", "false", "",
            "ap", ("none", "0"), ("none", "0"), ("none", "0"),
        ),
        # AP Mode (DHCP AP) plugged but NO DHCP lease yet (only lan_mgmt IP) -> NET off!
        (
            {"ideaswrt.setup.mode": "ap", "network.lan.proto": "dhcp", "network.lan_mgmt.ipaddr": "192.168.50.254", "dhcp.lan.ignore": "1"},
            True, ["192.168.50.254/24"], '{"up":false}', "1", "0", "false", "",
            "ap", ("none", "0"), ("none", "0"), ("none", "0"),
        ),
        # AP Mode (DHCP AP) plugged WITH real DHCP lease -> PON/LOS off, NET solid on
        (
            {"ideaswrt.setup.mode": "ap", "network.lan.proto": "dhcp", "network.lan_mgmt.ipaddr": "192.168.50.254", "dhcp.lan.ignore": "1"},
            True, ["192.168.0.50/24", "192.168.50.254/24"], '{"up":true,"ipv4-address":[{"address":"192.168.0.50"}]}', "1", "0", "false", "",
            "ap", ("none", "0"), ("none", "0"), ("none", "1"),
        ),
        # Ethernet WAN Router Mode WAN up -> PON/LOS off, NET solid on
        (
            {"ideaswrt.setup.mode": "router", "ideaswrt.setup.done": "1"},
            True, ["192.168.50.1/24"], "{}", "1", "0", "true", "wan",
            "router", ("none", "0"), ("none", "0"), ("none", "1"),
        ),
        # Ethernet WAN Router Mode WAN down -> PON/LOS/NET all off
        (
            {"ideaswrt.setup.mode": "router", "ideaswrt.setup.done": "1"},
            True, ["192.168.50.1/24"], "{}", "1", "0", "false", "",
            "router", ("none", "0"), ("none", "0"), ("none", "0"),
        ),
        # Fresh unconfigured desk boot (no fibre, done=0) -> PON/LOS off (NO red LOS blink!)
        (
            {"ideaswrt.setup.done": "0", "network.wan.device": "pon0"},
            True, ["192.168.50.1/24"], "{}", "1", "0", "false", "",
            "none", ("none", "0"), ("none", "0"), ("none", "0"),
        ),
        # GPON Combo with no light -> PON off, LOS blinking (timer 500)
        (
            {"ideaswrt.setup.mode": "combo", "ideaswrt.setup.done": "1"},
            True, ["192.168.50.1/24"], "{}", "1", "2", "false", "",
            "combo", ("none", "0"), ("timer", "500"), ("none", "0"),
        ),
        # GPON Combo with light + WAN up -> PON on, LOS off, NET netdev pppoe-wan
        (
            {"ideaswrt.setup.mode": "combo", "ideaswrt.setup.done": "1"},
            True, ["192.168.50.1/24"], "{}", "0", "5", "true", "pppoe-wan",
            "combo", ("none", "1"), ("none", "0"), ("netdev", "pppoe-wan"),
        ),
        # GPON Bridge with light -> PON on, LOS off, NET off
        (
            {"ideaswrt.setup.mode": "bridge", "ideaswrt.setup.done": "1"},
            True, ["192.168.100.1/24"], "{}", "0", "5", "true", "pppoe-wan",
            "bridge", ("none", "1"), ("none", "0"), ("none", "0"),
        ),
    ],
)
def test_linemon_leds_and_modes(
    uci_kv, wired_up, ip_addrs, ifstatus_json, dark, st, wan_up, l3, exp_mode, exp_pon, exp_los, exp_net
):
    linemon = ROOT / "package/luci-app-ideaswrt/root/usr/sbin/ideaswrt-linemon"
    with tempfile.TemporaryDirectory() as td:
        td_p = Path(td)
        store = td_p / "uci.store"
        store.write_text("".join(f"{k}={v}\n" for k, v in uci_kv.items()), encoding="utf-8", newline="\n")
        mock_uci = td_p / "uci"
        _write_mock_uci(mock_uci, store)

        mock_ip = td_p / "ip"
        ip_out = "".join(f"    inet {a} scope global br-lan\n" for a in ip_addrs)
        mock_ip.write_text(f"#!/bin/sh\nprintf '%s' '{ip_out}'\n", encoding="utf-8", newline="\n")
        mock_ip.chmod(0o755)

        mock_ifstatus = td_p / "ifstatus"
        mock_ifstatus.write_text(f"#!/bin/sh\nprintf '%s\\n' '{ifstatus_json}'\n", encoding="utf-8", newline="\n")
        mock_ifstatus.chmod(0o755)

        # Minimal mock jsonfilter for host tests where OpenWrt jsonfilter isn't installed
        mock_bin = td_p / "bin"
        mock_bin.mkdir()
        mock_jf = mock_bin / "jsonfilter"
        mock_jf.write_text(
            """#!/bin/sh
data=$(cat)
while [ $# -gt 0 ]; do
	if [ "$1" = "-e" ]; then
		expr="$2"; shift 2
	else
		shift
	fi
done
case "$expr" in
	"@.up") printf '%s' "$data" | sed -n 's/.*"up":\\(true\\|false\\).*/\\1/p' ;;
	*'ipv4-address'*) printf '%s' "$data" | sed -n 's/.*"address":"\\([^"]*\\)".*/\\1/p' ;;
esac
""",
            encoding="utf-8",
            newline="\n",
        )
        mock_jf.chmod(0o755)

        led_dir = td_p / "leds"
        for name in ("pon", "los", "net"):
            d = led_dir / name
            d.mkdir(parents=True)
            (d / "max_brightness").write_text("1\n", encoding="utf-8", newline="\n")
            # Seed with blinking red LOS to prove update_leds explicitly silences it
            (d / "trigger").write_text("timer\n", encoding="utf-8", newline="\n")
            (d / "brightness").write_text("1\n", encoding="utf-8", newline="\n")

        net_dir = td_p / "net"
        (net_dir / "br-lan").mkdir(parents=True)
        # Wi-Fi AP keeps br-lan carrier=1 even when Ethernet ports are unplugged
        (net_dir / "br-lan" / "carrier").write_text("1\n", encoding="utf-8", newline="\n")
        for n in range(1, 5):
            (net_dir / f"lan{n}").mkdir(parents=True)
            (net_dir / f"lan{n}" / "carrier").write_text(f"{'1' if (wired_up and n == 1) else '0'}\n", encoding="utf-8", newline="\n")

        runner = td_p / "run.sh"
        runner.write_text(
            f"""set -e
LINEMON_LIB_ONLY=1
LINEMON_UCI="{mock_uci.as_posix()}"
LINEMON_IP="{mock_ip.as_posix()}"
LINEMON_IFSTATUS="{mock_ifstatus.as_posix()}"
LINEMON_JSONFILTER="{mock_jf.as_posix()}"
LINEMON_LED_DIR="{led_dir.as_posix()}"
LINEMON_NET_DIR="{net_dir.as_posix()}"
. "{linemon.as_posix()}"
LED_PON=pon LED_LOS=los LED_NET=net
m=$(detect_mode)
printf 'MODE=%s\\n' "$m"
update_leds "$m" "{dark}" "{st}" "{wan_up}" "{l3}"
""",
            encoding="utf-8",
            newline="\n",
        )
        r = subprocess.run([SHELL, runner.as_posix()], cwd=ROOT, capture_output=True, text=True, env={**os.environ, "MSYS": "noglob"})
        assert r.returncode == 0, r.stderr
        assert r.stdout.strip() == f"MODE={exp_mode}"

        def read_led(name):
            d = led_dir / name
            trig = (d / "trigger").read_text("utf-8").strip()
            if trig == "timer":
                return trig, (d / "delay_on").read_text("utf-8").strip()
            if trig == "netdev":
                return trig, (d / "device_name").read_text("utf-8").strip()
            return trig, (d / "brightness").read_text("utf-8").strip()

        assert read_led("pon") == exp_pon
        assert read_led("los") == exp_los
        assert read_led("net") == exp_net


@pytest.mark.skipif(not SHELL, reason="POSIX shell not installed")
def test_dnsdirector_static_ap_bypass():
    script = ROOT / "package/luci-app-ideaswrt/root/usr/libexec/ideaswrt/dnsdirector"
    with tempfile.TemporaryDirectory() as td:
        td_p = Path(td)
        store = td_p / "uci.store"
        store.write_text(
            "\n".join(
                [
                    "ideaswrt.setup.mode=ap",
                    "network.lan.proto=static",
                    "network.lan.ipaddr=192.168.0.2",
                    "dhcp.lan.ignore=1",
                    "dnsdirector.global.enabled=1",
                    "dnsdirector.global.mode=router",
                    "dnsdirector.global.strict_dot=1",
                    "dnsdirector.global.block_doh=1",
                ]
            )
            + "\n",
            encoding="utf-8",
            newline="\n",
        )
        mock_uci = td_p / "uci"
        _write_mock_uci(mock_uci, store)

        nft_log = td_p / "nft.log"
        mock_nft = td_p / "nft"
        mock_nft.write_text(
            f"""#!/bin/sh
if [ "$1" = "list" ]; then exit 1; fi
cat >> "{nft_log.as_posix()}"
""",
            encoding="utf-8",
            newline="\n",
        )
        mock_nft.chmod(0o755)

        dnsmasq_dir = td_p / "dnsmasq.d"
        dnsmasq_dir.mkdir()
        (dnsmasq_dir / "ideaswrt-dnsdirector.conf").write_text("stale\n", encoding="utf-8", newline="\n")

        env = {
            **os.environ,
            "MSYS": "noglob",
            "DNSDIR_UCI": mock_uci.as_posix(),
            "DNSDIR_NFT": mock_nft.as_posix(),
            "DNSDIR_LOGGER": "true",
            "DNSDIR_DNSMASQ_DIR": dnsmasq_dir.as_posix(),
            "DNSDIR_DNSMASQ_INIT": "/nonexistent",
            "DNSDIR_DNSMASQ_CONF_GLOB": "/nonexistent/*",
        }
        r1 = subprocess.run([SHELL, str(script), "apply"], cwd=ROOT, capture_output=True, text=True, env=env)
        assert r1.returncode == 0, r1.stderr
        nft_cmds = nft_log.read_text("utf-8")
        assert "delete table inet ideaswrt_dnsdir" in nft_cmds
        assert "chain prerouting" not in nft_cmds
        assert not (dnsmasq_dir / "ideaswrt-dnsdirector.conf").exists()

        r2 = subprocess.run([SHELL, str(script), "status"], cwd=ROOT, capture_output=True, text=True, env=env)
        assert "state: bypassed (ap/bridge)" in r2.stdout


@pytest.mark.skipif(not SHELL, reason="POSIX shell not installed")
def test_2g_channels_1_6_11():
    hotplug = ROOT / "package/luci-app-ideaswrt/root/etc/hotplug.d/ieee80211/14-ideaswrt-2g-channels"
    ucidef = ROOT / "package/luci-app-ideaswrt/root/etc/uci-defaults/96_ideaswrt_2g_channels"

    def run_script(script, initial_kv):
        with tempfile.TemporaryDirectory() as td:
            td_p = Path(td)
            store = td_p / "uci.store"
            store.write_text("".join(f"{k}={v}\n" for k, v in initial_kv.items()), encoding="utf-8", newline="\n")
            mock_uci = td_p / "uci"
            _write_mock_uci(mock_uci, store)
            env = {**os.environ, "MSYS": "noglob", "ACTION": "add", "CH2G_UCI": mock_uci.as_posix()}
            r = subprocess.run([SHELL, str(script)], cwd=ROOT, capture_output=True, text=True, env=env)
            assert r.returncode == 0, r.stderr
            return _read_store(store)

    # Fresh boot hotplug sets 1 6 11 on auto 2g radio, ignores 5g and fixed channel
    got = run_script(
        hotplug,
        {
            "wireless.radio0": "wifi-device",
            "wireless.radio0.band": "2g",
            "wireless.radio0.channel": "auto",
            "wireless.radio1": "wifi-device",
            "wireless.radio1.band": "5g",
            "wireless.radio1.channel": "auto",
        },
    )
    assert got["wireless.radio0.channels"] == "1 6 11"
    assert "wireless.radio1.channels" not in got
    assert got["wireless.ideaswrt.ch2g"] == "1"

    # Legacy 1-13 migrated to 1 6 11 by both hotplug and uci-default; custom preserved
    got2 = run_script(
        ucidef,
        {
            "wireless.radio0": "wifi-device",
            "wireless.radio0.band": "2g",
            "wireless.radio0.channel": "auto",
            "wireless.radio0.channels": "1-13",
            "wireless.radio2": "wifi-device",
            "wireless.radio2.band": "2g",
            "wireless.radio2.channel": "auto",
            "wireless.radio2.channels": "1 11",
        },
    )
    assert got2["wireless.radio0.channels"] == "1 6 11"
    assert got2["wireless.radio2.channels"] == "1 11"


@pytest.mark.skipif(not SHELL, reason="POSIX shell not installed")
@pytest.mark.parametrize(
    ("uci_kv", "expected_err"),
    [
        ({"ideaswrt.setup.mode": "ap", "network.lan.proto": "static"}, "ap"),
        ({"network.lan.proto": "dhcp", "dhcp.lan.ignore": "1"}, "ap"),
        ({"ideaswrt.setup.mode": "bridge"}, "bridge"),
        ({"network.ontbridge": "interface"}, "bridge"),
    ],
)
def test_wifi_rpcd_ap_guest_rejected(uci_kv, expected_err):
    script = ROOT / "package/luci-app-ideaswrt/root/usr/libexec/rpcd/ideaswrt.wifi"
    with tempfile.TemporaryDirectory() as td:
        td_p = Path(td)
        store = td_p / "uci.store"
        store.write_text("".join(f"{k}={v}\n" for k, v in uci_kv.items()), encoding="utf-8", newline="\n")
        mock_uci = td_p / "uci"
        _write_mock_uci(mock_uci, store)

        # Strip jshn import & case dispatch to exercise real effective_mode() and guest_setup()
        src = script.read_text("utf-8")
        src = src.replace(
            ". /usr/share/libubox/jshn.sh",
            'json_init() { OUT=""; }; json_add_string() { OUT="$OUT $1=$2"; }; json_dump() { echo "$OUT"; }',
        )
        src = src.split('\ncase "$1" in\n')[0]
        patched = td_p / "wifi_lib.sh"
        patched.write_text(src + "\n", encoding="utf-8", newline="\n")

        runner = td_p / "run.sh"
        runner.write_text(
            f'set -e\nWIFI_UCI="{mock_uci.as_posix()}"\n. "{patched.as_posix()}"\nguest_setup\n',
            encoding="utf-8",
            newline="\n",
        )
        r = subprocess.run([SHELL, runner.as_posix()], cwd=ROOT, capture_output=True, text=True, env={**os.environ, "MSYS": "noglob"})
        assert r.returncode == 0, r.stderr
        assert f"error={expected_err}" in r.stdout


def test_patch_0024_preserves_dns_and_sqm():
    p = ROOT / "patches/0024-airoha-en7523-gn630v-preserve-dns-and-sqm-offload-on.patch"
    raw = p.read_bytes()
    assert b"\r\n" not in raw
    text = raw.decode("utf-8")
    assert "ideaswrt.setup.done" in text
    assert "ideaswrt.setup.dns_init" in text
    assert "sqm_enabled" in text
    assert "firewall.@defaults[0].flow_offloading" in text


def test_patch_0025_wifi_ntp_and_ap_offload():
    p = ROOT / "patches/0025-airoha-en7523-gn630v-wifi-ntp-and-ap-offload-stabili.patch"
    raw = p.read_bytes()
    assert b"\r\n" not in raw
    text = raw.decode("utf-8")
    assert "/pool.ntp.org/1.1.1.1" in text
    assert "/pool.ntp.org/8.8.8.8" in text
    assert "htmode=HE80" in text
    assert "36 40 44 48 149 153 157 161" in text
    assert "psk2" in text
    assert 'disable_reason="AP mode"' in text


@pytest.mark.skipif(not SHELL, reason="POSIX shell not installed")
def test_13_wifi_keeps_2g_he20():
    script = ROOT / "package/luci-app-ideaswrt/root/etc/hotplug.d/ieee80211/13-ideaswrt-wifi"
    with tempfile.TemporaryDirectory() as td:
        td_p = Path(td)
        store = td_p / "uci.store"
        store.write_text(
            "\n".join(
                [
                    "wireless.radio0=wifi-device",
                    "wireless.radio0.band=2g",
                    "wireless.radio0.htmode=HE20",
                    "wireless.radio1=wifi-device",
                    "wireless.radio1.band=5g",
                    "wireless.default_radio0=wifi-iface",
                    "wireless.default_radio0.mode=ap",
                ]
            )
            + "\n",
            encoding="utf-8",
            newline="\n",
        )
        mock_uci = td_p / "uci"
        _write_mock_uci(mock_uci, store)
        env = {**os.environ, "MSYS": "noglob", "ACTION": "add", "WIFI_DEFAULTS_UCI": mock_uci.as_posix()}
        r = subprocess.run([SHELL, str(script)], cwd=ROOT, capture_output=True, text=True, env=env)
        assert r.returncode == 0, r.stderr
        got = _read_store(store)
        assert got["wireless.radio0.htmode"] == "HE20"
        assert got["wireless.default_radio0.ieee80211k"] == "1"
        assert got["wireless.default_radio0.bss_transition"] == "1"


@pytest.mark.skipif(not SHELL, reason="POSIX shell not installed")
def test_chanheal_survey_and_csa_flags():
    script = ROOT / "package/luci-app-ideaswrt/root/usr/sbin/ideaswrt-chanheal"
    with tempfile.TemporaryDirectory() as td:
        td_p = Path(td)
        mock_iw = td_p / "iw"
        mock_iw.write_text(
            """#!/bin/sh
cat <<'EOF'
Survey data from phy1-ap0
	frequency:			5180 MHz
	channel active time:		100 ms
	channel busy time:		90 ms
	channel transmit time:		10 ms
Survey data from phy1-ap0
	frequency:			5180 MHz [in use]
	channel active time:		5000 ms
	channel busy time:		1000 ms
	channel transmit time:		200 ms
EOF
""",
            encoding="utf-8",
            newline="\n",
        )
        mock_iw.chmod(0o755)
        runner = td_p / "run.sh"
        runner.write_text(
            f"""set -e
CHANHEAL_LIB_ONLY=1
CHANHEAL_IW="{mock_iw.as_posix()}"
. "{script.as_posix()}"
printf 'SURVEY=%s\\n' "$(survey_freq phy1-ap0 5180)"
printf 'CSA5=%s\\n' "$(csa_payload 5g HE80 5745 5775 1 80)"
printf 'CSA2=%s\\n' "$(csa_payload 2g HE20 2437 2437 0 20)"
""",
            encoding="utf-8",
            newline="\n",
        )
        r = subprocess.run([SHELL, runner.as_posix()], cwd=ROOT, capture_output=True, text=True, env={**os.environ, "MSYS": "noglob"})
        assert r.returncode == 0, r.stderr
        lines = dict(line.split("=", 1) for line in r.stdout.strip().splitlines())
        assert lines["SURVEY"] == "5180 5000 1000 200"
        csa5 = json.loads(lines["CSA5"])
        assert csa5["ht"] is True and csa5["vht"] is True and csa5["he"] is True and csa5["bandwidth"] == 80
        csa2 = json.loads(lines["CSA2"])
        assert csa2["ht"] is True and csa2["he"] is True and "vht" not in csa2


@pytest.mark.skipif(not SHELL, reason="POSIX shell not installed")
def test_stale6_automerge_and_dedup():
    script = ROOT / "package/luci-app-ideaswrt/root/etc/hotplug.d/iface/33-ideaswrt-stale6"
    with tempfile.TemporaryDirectory() as td:
        td_p = Path(td)
        store = td_p / "uci.store"
        store.write_text("", encoding="utf-8", newline="\n")
        mock_uci = td_p / "uci"
        _write_mock_uci(mock_uci, store)
        mock_ip = td_p / "ip"
        mock_ip.write_text(
            """#!/bin/sh
cat <<'EOF'
3: br-lan inet6 2001:db8:1::1/64 scope global deprecated
3: br-lan inet6 2001:db8:1::1/64 scope global deprecated
4: br-lan inet6 2001:db8:1::2/64 scope global deprecated
5: wg0 inet6 2001:db8:9::1/64 scope global deprecated
EOF
""",
            encoding="utf-8",
            newline="\n",
        )
        mock_ip.chmod(0o755)
        env = {
            **os.environ,
            "MSYS": "noglob",
            "STALE6_DRY": "1",
            "STALE6_IP": mock_ip.as_posix(),
            "STALE6_UCI": mock_uci.as_posix(),
        }
        r = subprocess.run([SHELL, str(script)], cwd=ROOT, capture_output=True, text=True, env=env)
        assert r.returncode == 0, r.stderr
        assert "flags interval" in r.stdout
        assert "auto-merge" in r.stdout
        assert "ip6 saddr @stale_prefixes" in r.stdout
        assert "2001:db8:9::1/64" not in r.stdout
        assert r.stdout.count("2001:db8:1::1/64") == 1


@pytest.mark.skipif(not SHELL, reason="POSIX shell not installed")
def test_dnsdirector_flock_guest_isolate_and_doh_ip_block():
    script = ROOT / "package/luci-app-ideaswrt/root/usr/libexec/ideaswrt/dnsdirector"
    assert "flock -x 9" in script.read_text("utf-8")
    with tempfile.TemporaryDirectory() as td:
        td_p = Path(td)
        store = td_p / "uci.store"
        store.write_text(
            "\n".join(
                [
                    "ideaswrt.setup.mode=combo",
                    "network.lan.proto=static",
                    "network.lan.ipaddr=192.168.50.1",
                    "network.lan.netmask=255.255.255.0",
                    "dnsdirector.global.enabled=1",
                    "dnsdirector.global.mode=custom1",
                    "dnsdirector.global.custom1=192.168.50.10",
                    "dnsdirector.global.strict_dot=1",
                    "dnsdirector.global.block_doh=1",
                ]
            )
            + "\n",
            encoding="utf-8",
            newline="\n",
        )
        mock_uci = td_p / "uci"
        _write_mock_uci(mock_uci, store)
        nft_log = td_p / "nft.log"
        mock_nft = td_p / "nft"
        mock_nft.write_text(
            f'#!/bin/sh\nif [ "$1" = "list" ]; then exit 0; fi\ncat > "{nft_log.as_posix()}"\n',
            encoding="utf-8",
            newline="\n",
        )
        mock_nft.chmod(0o755)
        dnsmasq_dir = td_p / "dnsmasq.d"
        dnsmasq_dir.mkdir()
        env = {
            **os.environ,
            "MSYS": "noglob",
            "DNSDIR_UCI": mock_uci.as_posix(),
            "DNSDIR_NFT": mock_nft.as_posix(),
            "DNSDIR_LOGGER": "true",
            "DNSDIR_LOCK": (td_p / "dnsdir.lock").as_posix(),
            "DNSDIR_DNSMASQ_DIR": dnsmasq_dir.as_posix(),
            "DNSDIR_DNSMASQ_INIT": "/nonexistent",
            "DNSDIR_DNSMASQ_CONF_GLOB": "/nonexistent/*",
        }
        r = subprocess.run([SHELL, str(script), "apply"], cwd=ROOT, capture_output=True, text=True, env=env)
        assert r.returncode == 0, r.stderr
        nft_out = nft_log.read_text("utf-8")
        # Guest Wi-Fi redirected to router :53 instead of cross-zone DNAT to LAN custom DNS
        assert 'iifname "br-guest" tcp dport 53 counter redirect to :53 comment "dnsdir guest isolate"' in nft_out
        assert nft_out.index('dnsdir guest isolate') < nft_out.index('dnat ip to 192.168.50.10:53')
        # DoH IPv4/IPv6 TCP/UDP 443 reject rules present when block_doh=1
        assert 'comment "dnsdir block DoH4"' in nft_out
        assert 'comment "dnsdir block DoH6"' in nft_out


@pytest.mark.skipif(not SHELL, reason="POSIX shell not installed")
def test_bridger_blacklists_br_lan():
    script = ROOT / "package/luci-app-ideaswrt/root/etc/uci-defaults/96_ideaswrt_bridger"
    assert b"\r\n" not in script.read_bytes()
    with tempfile.TemporaryDirectory() as td:
        td_p = Path(td)
        store = td_p / "uci.store"
        store.write_text("bridger.@defaults[0]=defaults\n", encoding="utf-8", newline="\n")
        mock_uci = td_p / "uci"
        mock_uci.write_text(
            f"""#!/bin/sh
STORE="{store.as_posix()}"
[ "$1" = "-q" ] && shift
cmd="$1"; shift
case "$cmd" in
get) awk -F= -v k="$1" '$1 == k {{ print substr($0, length(k) + 2); found = 1; exit }} END {{ exit(found ? 0 : 1) }}' "$STORE" ;;
add_list) printf '%s\\n' "$1" >> "$STORE" ;;
commit) : ;;
esac
""",
            encoding="utf-8",
            newline="\n",
        )
        mock_uci.chmod(0o755)
        r = subprocess.run(
            [SHELL, str(script)],
            cwd=ROOT,
            capture_output=True,
            text=True,
            env={**os.environ, "MSYS": "noglob", "BRIDGER_UCI": mock_uci.as_posix()},
        )
        assert r.returncode == 0, r.stderr
        assert "bridger.@defaults[0].blacklist=br-lan" in store.read_text("utf-8")
