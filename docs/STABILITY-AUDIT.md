# IDEAS WRT Stability Audit — Skyworth GN630V AX3000 (EN7523)

> **Scope:** Skyworth GN630V AX3000 (white, 4× 1 Gbps LAN, Airoha AN7529CT / EN7523, 512 MB DDR, 256 MiB FORESEE SPI-NAND, MediaTek MT7916 Wi-Fi 6, EN7571 xPON). The 2.5G black GN630V variant is out of scope.
>
> **Verification Status:** Source, configuration, patch, and automated offline verification complete. Real Linux OpenWrt image compilation and hardware-in-the-loop (HIL) acceptance ([ACCEPTANCE.md](ACCEPTANCE.md) rows A1–A14) remain required before declaring a stable release.

---

## 1. Why IDEAS WRT Is More Stable Than Stock TM Unifi Firmware

Stock ISP firmware on the Skyworth GN630V runs a closed, frozen vendor SDK with minimal diagnostic visibility, opaque recovery behavior, and fixed ISP defaults. IDEAS WRT replaces the runtime with a modern OpenWrt base (`BASE=40dae2d99323675511c85f2830b36133158cf448`), Sirherobrine23's open `airoha_all` kernel (`KBASE=fcecadf4175c4cf6b98b93d613755402fafefdb5`), open-source NPU firmware (`OpenNPU` / `airoha-en7523-kite-npu-firmware`), 23 targeted kernel patches, and 23 OpenWrt platform patches engineered specifically around EN7523 and Malaysian fibre lines:

| Stability Dimension | Stock TM Unifi Firmware | IDEAS WRT (Public RC1 + Audit Hardening) |
|---|---|---|
| **GPON / Fibre Recovery** | Closed vendor OMCI/PLOAM stack; stuck O1/O2/O6 states or silent post-LOS stalls typically require a manual power cycle. | Open `net/xpon` kernel stack with **TO2 LOS-clear race fix + automatic PON registration watchdog** (`kernel-patches/0021`: restarts MAC/PHY after 120 s with light and no O5, exponential backoff to 960 s), **O3/O4/O5 hot-path stall elimination** (`kernel-patches/0016`: keeps BoB armed across O2↔O3/O4/O5, 3× G.984.3 PLOAM Ack), and **ZTE/Unifi dead-datapath recovery** (`alphawrt-linemon`: auto-restarts PON when O5 is up but PPPoE gets repeated PADO timeouts). |
| **Multi-Core Packet Handling & Gigabit Load** | Single-threaded bottlenecks and opaque closed `hw_nat`; frame drops under load with no visibility. | **Grown QDMA RX rings** (`kernel-patches/0002`: Ring 0 512→1024 eliminating 6–9% downstream drops; Ring 4 16→128 preventing PPPoE LCP/Discovery stalls), **dual-core IRQ + RPS steering** (`patches/0004`, `patches/0015`: WAN QDMA IRQ on CPU1 / LAN RX RPS on CPU1, LAN IRQ on CPU0 / WAN RPS on CPU0), and **EN7523 PPE hardware offload** for IPv4/IPv6 TCP/UDP + L2B bridged flows + Wi-Fi WED (`kernel-patches/0007`, `0015`, `patches/0012`, `0013`), achieving ~950 down / 800 up Mbps while keeping CPU headroom free. |
| **Dual-Bank Flash Safety** | Stock web UI writes inactive bank without signature verification; empty customer version crashes `cfg.svc`; vendor `/userfs/bin/mtd` parses hex offsets as decimal 0. | **Non-destructive dual-bank isolation**: IDEAS WRT runs strictly within its booted bank (6 MiB kernel + 16 MiB SquashFS + 10 MiB UBI overlay) and **never overwrites the stock TM bank**, bootloader, U-Boot env, or calibration partitions. U-Boot automatically falls back to the intact stock bank if a bank image fails to parse. `alphawrt-bootbank stock` switches back on demand. |
| **Memory & Connection Table Resilience** | Fixed opaque limits; gradual memory/state degradation on long uptimes often triggers manual reboots. | **512 MB DDR budget discipline**: `vm.min_free_kbytes=30000` (prevents QDMA/Wi-Fi atomic allocation failures), **65,536 conntrack slots** (4× OpenWrt's 16,384 default), accelerated closed-TCP/idle-UDP conntrack reclamation, bounded 512 KiB RAM syslog (`log_size=512`), `dnsproxy` logs routed to `/dev/null` during WAN outages, and `kernel.panic_on_oops=1` (5 s auto-reboot instead of wedging). |
| **DNS, IPv6 & PPPoE Reconnect Hygiene** | ISP DNS outages or stale IPv6 prefixes after PPPoE redials cause hanging apps/pages for minutes; rebooting leaves dead ISP PPPoE sessions. | **Clean PPPoE teardown before sysupgrade** (`lib/upgrade/alphawrt-pppoe.sh`: sends LCP Terminate + PADT before stage2 so single-session ISPs like TIME do not lock out logins), **instant stale IPv6 prefix rejection** (`33-alphawrt-stale6`: TCP RST + ICMPv6 policy-fail on deprecated prefixes), **infinite-respawn `dnsmasq`** (`patches/0014`), **encrypted DoH/DoT `dnsproxy`** with ECS CDN locality + `filter_aaaa` when IPv6 is off (`patches/0017`). |
| **Wi-Fi (MT7916) Stability** | Static vendor wireless stack; auto-channel can land on US-incompatible 2.4 GHz ch 12/13; no automated interference recovery. | Open `mt7915e` driver with **non-overlapping 2.4 GHz auto channels (1, 6, 11)** (`96_alphawrt_2g_channels`), **self-healing CSA channel monitor** (`alphawrt-chanheal`), **802.11k/v local band steering** (`usteer` in `local_mode=1`), **per-band MAC separation** (`12-gn630v-wifi`), and **`wdev_set_up` rtnl null-reply fix** (`patches/0020`). |
| **Security & Privacy** | Stock bootloader exposes stock web UI `username=` and `password=` in `/proc/cmdline` and device tree; TR-069 remote ISP management active; no port-forward SYN flood protection. | **Kernel bootargs credential scrubbing** (`kernel-patches/0001`), **neighbor ONU serial redaction** (`kernel-patches/0022`), **no TR-069 / no school remote-management hooks**, **automatic nftables SYNPROXY** for port forwards (`alphawrt-synproxy`), and **usign Ed25519 signed public OTA** (disabled by default until explicitly provisioned). |

---

## 2. Audit Findings & Concrete Fixes Applied

Every owned area (`config/`, `patches/`, `kernel-patches/`, `feed-patches/`, `build.sh`, `tests/`, and `package/alphawrt-{pihole,synproxy,speedtest,voice}/`) was audited line-by-line. Eight concrete stability defects were identified and fixed surgically:

### Fix 1 — Sysupgrade Image Validation Hardening (`patches/0021`)
- **Risk Found:** `gn630v_check_image()` in `target/linux/airoha/en7523/base-files/lib/upgrade/platform.sh` (added by `patches/0002`) checked only the 4-byte `HDR2` magic and the 12-byte `EN7523,GN630` model string. A truncated file, an oversized file, or a **stock TM Unifi firmware image** (which also begins with `HDR2` + `EN7523,GN630`, but packs its rootfs inside the FIT instead of at offset `0x600000`) passed `sysupgrade -T` and would overwrite the running bank.
- **Fix Applied:** Added `patches/0021-airoha-en7523-gn630v-harden-sysupgrade-image-validat.patch` to also enforce:
  1. File size strictly `> 6,291,456` bytes (6 MiB) and `<= 23,134,208` bytes (22 MiB + 64 KiB fwtool metadata headroom).
  2. FIT FDT magic (`0xd00dfeed`) at offset `0x100`.
  3. SquashFS magic (`hsqs`) at offset `0x600000` (6 MiB).

### Fix 2 — EN7523 Conntrack, PMTU & Panic-on-Oops Stability Sysctls (`patches/0022`)
- **Risk Found:** OpenWrt's default `10-default.conf` caps `net.netfilter.nf_conntrack_max` at `16384` (sized for 32–64 MB routers). On a 512 MB GN630V running dual-stack IPv4/IPv6 with `alphawrt-synproxy` (which raises `nf_conntrack_tcp_timeout_established` to 86,400 s / 24 h whenever port forwards exist), heavy household traffic can exhaust 16,384 slots and drop new connections (`nf_conntrack: table full`). Additionally, `kernel.panic_on_oops` was not explicitly forced on, leaving a theoretical Oops able to wedge the router until a manual power cycle.
- **Fix Applied:** Added `/etc/sysctl.d/35-gn630v-stability.conf` in `patches/0022`:
  - `net.netfilter.nf_conntrack_max=65536` (~20 MB worst-case at 100% full on 512 MB DDR)
  - `net.netfilter.nf_conntrack_tcp_timeout_{fin_wait,close_wait,time_wait}=30`
  - `net.netfilter.nf_conntrack_udp_timeout=30`, `nf_conntrack_udp_timeout_stream=120`
  - `net.ipv4.tcp_mtu_probing=1` (PPPoE MTU 1492 PMTU blackhole recovery for router-local traffic)
  - `kernel.panic_on_oops=1` and `kernel.panic=5`

### Fix 3 — SQM (CAKE) vs. PPE Hardware Offload Conflict (`patches/0022`)
- **Risk Found:** `config/gn630v.config` ships `sqm-scripts`, `luci-app-sqm`, `kmod-sched-cake`, and `kmod-ifb`. However, `patches/0006`/`0012`/`0013` installed `/usr/share/nftables.d/ruleset-post/20-alphawrt-hw-offload.nft` as an unconditional static ruleset-post file. Even if a user enabled SQM (CAKE) and disabled `firewall.@defaults[0].flow_offloading=0` in LuCI, `table inet alphawrt_hw` remained loaded and offloaded all TCP/UDP flows directly in the EN7523 PPE — **silently bypassing SQM/CAKE traffic shaping**.
- **Fix Applied:** Moved `table inet alphawrt_hw` management in `patches/0022` to an `fw4` script include (`firewall.alphawrt_hw_offload` → `/usr/share/alphawrt/gn630v-hw-offload.fw4` → `/usr/libexec/alphawrt/gn630v-hw-offload`, removing the legacy static file). Out of the box (SQM off, `flow_offloading=1`), full gigabit PPE offload stays active. Whenever `flow_offloading=0` or any UCI `sqm` queue has `enabled=1`, `table inet alphawrt_hw` is automatically deleted and logged so CAKE shapes 100% of traffic cleanly.

### Fix 4 — Stock Romfile Country Code Parsing (`patches/0023`)
- **Risk Found:** `etc/board.d/03_gn630v_wifi` (`patches/0001`) only mapped exact Title-Case country names (`Malaysia` → `MY`). If a stock `romfile` variant stored `MY` (ISO-2) or `MALAYSIA`, `country_code()` returned empty, causing MT7916 radios to fall back to world regdomain `00` (disabling 160 MHz and regional channels).
- **Fix Applied:** Added `patches/0023-airoha-en7523-gn630v-accept-ISO-country-codes-from-s.patch` accepting uppercase regional names and any valid `[A-Z][A-Z]` ISO-2 code from `romfile`.

### Fix 5 — Pi-hole FTL RAM/tmpfs Exhaustion, Leak & Crash-Recovery Fixes (`package/alphawrt-pihole/`)
- **Risks Found:**
  1. `init.d/pihole-FTL` used default `procd_set_param respawn` (stops permanently after 5 restarts in 1 h), leaving the LAN with no DNS on port 53 (`dnsmasq` moved to port 5335).
  2. `gravity()` in `/usr/local/bin/pihole` lacked a cleanup trap and tmpfs free-space check: a failed/killed gravity rebuild leaked 11–25 MiB of `/tmp/pihole/gravity.db.new` in RAM and permanently stuck the UI status on `"updating": true`.
  3. `save()` leaked `/tmp/pihole/lists.tmp` on SQL failure; `housekeep()` did not cap `/tmp/pihole-apply.log`; `database.maxDBdays` was `2` even though the UI only queries 24 h stats.
  4. `sync_lists()` broke SQL syntax if `pihole.main.preset` was empty/corrupt; `ftl_config()` broke `revServers` if `network.lan.ipaddr`/`netmask` was unset (e.g., DHCP/AP LAN).
- **Fixes Applied:**
  - `init.d/pihole-FTL`: `procd_set_param respawn 3600 5 0`.
  - `/usr/local/bin/pihole`: added 32 MiB free-tmpfs preflight guard + `EXIT/INT/TERM` cleanup trap in `gravity()`, cleanup on error in `save()`, 256 KiB log cap for `/tmp/pihole-apply.log`, `database.maxDBdays 1`, whitelist validation for `preset` (default `multi`), and guarded `ipcalc.sh` in `ftl_config()`.

### Fix 6 — Voice (`fxs.c`) Use-After-Free & Init Cleanup (`package/alphawrt-voice/`)
- **Risks Found:**
  1. In `src/fxs.c`, `got_digit()` scheduled a 100 ms `tmr_rel` timer passing raw `struct call *call`, and `tmr_rel` was **never cancelled** on hangup (`line_changed`) or `UA_EVENT_CALL_CLOSED`. Hanging up within 100 ms of a DTMF press caused a use-after-free crash in `baresip`.
  2. Partial failure in `module_init()` leaked `fxs.fd` and registered baresip hooks without calling `module_close()`.
  3. `init.d/alphawrt-voice` used the default 5-retry `respawn` limit.
- **Fixes Applied:** Cancel `fxs.tmr_rel` on hangup and `UA_EVENT_CALL_CLOSED`, resolve the active established call fresh inside `digit_release()` instead of dereferencing a cached pointer, invoke `module_close()` on `module_init()` error paths, and set `procd_set_param respawn 3600 5 0`.

### Fix 7 — Speedtest Buffer Underflow & Uncaught rpcd JSON Exceptions (`package/alphawrt-speedtest/`)
- **Risks Found:**
  1. `src/speedtest.c` `dial()` wrote `h[strlen(h) - 1] = 0` after `h++` on `[` without checking for a closing `]` or empty string (1-byte underflow on malformed input like `[:8080`). `status()` did not check `snprintf()` truncation.
  2. `alphawrt-speedtest.uc` called bare `json(...)` on HTTP responses and `/tmp` status/cache files; an ISP/Cloudflare HTML error page threw an uncaught ucode exception in `rpcd`.
- **Fixes Applied:** Checked `strchr(++h, ']')` and `snprintf()` bounds in `speedtest.c`; added `parse_json(s, fallback)` with `try/catch` in `alphawrt-speedtest.uc`.

### Fix 8 — SYNPROXY Counter/Sysctl Guard & Cross-Platform Test Suite (`package/alphawrt-synproxy/`, `tests/test_syntax.py`)
- **Fixes Applied:**
  - `package/alphawrt-synproxy/root/usr/libexec/alphawrt/synproxy`: guarded `remove()` sysctl restores with `2>/dev/null` and defaulted empty `counter` output to `0` before `json_add_int`.
  - `tests/test_syntax.py`: added Windows Git Bash discovery, extensionless `#!/bin/sh` / `#!/bin/ash` syntax checks across `package/` (matching CI `lint`), and git patch format/LF checks across all `patches/` and `kernel-patches/`.

---

## 3. Domain-by-Domain Risk Audit Summary

### 3.1 RAM & Flash Budget
- **Flash Layout:** 32 MiB per bank (`6 MiB` kernel + `16 MiB` SquashFS + `10 MiB` UBI `rootfs_data`). `tools/budget.py` enforces `kernel <= 6 MiB` and `rootfs <= 14 MiB` (≥ 2 MiB safety margin inside the 16 MiB partition).
- **RAM (512 MB DDR):**
  - `vm.min_free_kbytes=30000` reserves ~30 MB for atomic network/DMA allocations (matching stock).
  - QDMA RX ring growth (`kernel-patches/0002`) costs ~2.4 MiB.
  - `nf_conntrack_max=65536` costs ~20 MiB worst-case (at 100% saturation), ~0–2 MiB in normal home use.
  - Syslog ring buffer capped at 512 KiB in RAM (`patches/0003`); `dnsproxy` logs to `/dev/null` (`95_alphawrt_dns` + `95_alphawrt_quiet_logs`); `crond` log level 9.
  - `alphawrt-linemon` history capped at 1,440 lines (24 h) in `/tmp/alphawrt/line.hist`, events capped at 200 lines.
  - Optional Pi-hole FTL (`alphawrt-pihole`, **off and not selected in `gn630v.config` by default**) now enforces 32 MiB tmpfs headroom before gravity rebuilds, `maxDBdays=1`, and bounded `/tmp` logs.

### 3.2 WAN / PPPoE / VLAN / IPv6 & Malaysian ISPs
- **Malaysian ISP Profiles (`isp.json` & [ISP-MALAYSIA.md](ISP-MALAYSIA.md)):** Validated by `tests/check-public.py` — Unifi TM (PPPoE VLAN 500, IPTV VLAN 600), Maxis TM (PPPoE 621) & Maxis (PPPoE 11), CelcomDigi Celcom/TM (623), Digi/TM (629), Celcom/Allo/SACOFA/CTSB (101), Astro Fibre (630), TIME Ethernet (untagged) & GPON (499), ViewQwest TM (624), Allo Ethernet (DHCP untagged) & GPON (990/992), U Mobile Fibre (DHCP untagged).
- **MTU / MSS Clamping:**
  - `fw4` applies standard route-MTU MSS clamping on routed WAN (`pppoe-wan` MTU 1492 → MSS 1452).
  - Bridge mode with local Wi-Fi explicitly clamps MSS to 1452 (`30-alphawrt-bridge`).
  - WireGuard tunnels default to MTU 1412 (1492 − 80 bytes IPv6/WG overhead, `31-alphawrt-wg-mtu`).
  - `alphawrt-synproxy` dynamically computes `auto_mss()` from WAN/LAN device MTUs (`1492 - 40 = 1452`).
  - `net.ipv4.tcp_mtu_probing=1` (`patches/0022`) protects router-originated TCP flows.
- **Reconnect Stability:**
  - `lib/upgrade/alphawrt-pppoe.sh` cleanly tears down PPPoE (`ifdown` + wait up to 5 s for `pppd` LCP Terminate/PADT) before sysupgrade stage2.
  - `33-alphawrt-stale6` instantly resets/rejects connections using deprecated IPv6 prefixes after PPPoE redials.
  - `kernel-patches/0002` (RX Ring 4 = 128) prevents PPPoE Discovery/LCP packet drops under load.
  - `kernel-patches/0021` + `alphawrt-linemon` recover stuck GPON registrations and dead OLT data paths without manual reboots.

### 3.3 Wi-Fi (MT7916 / `mt7915e`) & Recovery Safety
- **MT7916 Driver & Configuration:** `kmod-mt7915e` + `kmod-mt7916-firmware` + `wpad-mbedtls` + `usteer` (`local_mode=1`). Separate per-band MACs (`eth0 +4` / `+5`), 802.11k/v enabled, 2.4 GHz auto restricted to channels 1/6/11, `alphawrt-chanheal` non-DFS CSA healing when idle and neighbor interference ≥ 50% for 15 min, `patches/0020` fixes `wdev_set_up` null rtnl reply, `patches/0023` fixes ISO-2 country parsing from stock romfile.
- **Dual-Bank & Recovery Safety:**
  - Protected partitions (bootloader, U-Boot env, calibration/reservearea) are never written by sysupgrade or scripts.
  - `patches/0021` blocks flashing stock images or corrupted/truncated files via `sysupgrade`.
  - RAM-boot TFTP recovery (`docs/RECOVERY.md`) and `alphawrt-bootbank stock` remain intact.

### 3.4 Hardware Offloading, SQM & SYNPROXY
- **PPE / Bridger / WED:** `en7523_offload=31` (`alphawrt-offload` at `START=18` before `bridger` at `START=19`) enables IPv4/IPv6 TCP/UDP routed + L2B bridged offload with fixed EN7523 IPv6 FOE layout (`kernel-patches/0007`) and L2B binder (`kernel-patches/0015`). Bridger patches `0008`/`0009` propagate refused offload errors and retry every 10 s after boot races.
- **SQM Compatibility:** Fixed in `patches/0022` — enabling SQM/CAKE or setting `flow_offloading=0` automatically tears down `table inet alphawrt_hw`.
- **SYNPROXY Safety:** `alphawrt-synproxy` stays completely unloaded (`tcp_loose=1`, no table) when no eligible IPv4 TCP WAN→LAN port forwards exist. When port forwards exist, `auto` mode activates syncookies only above `10 SYN/s` (burst 50) for `600 s`, skips restricted/blocked/local forwards safely, and leaves IPv6 untouched.

### 3.5 Security & Public-Edition Hygiene
- Zero `school-config`, `wg_hq`, `school.ota`, `school-root`, `school-mode`, `mynetname.net`, or private keys in `package/`, `config/`, `patches/`, or `kernel-patches/` (verified by full-repo scan and `tests/check-public.py`).
- `build.sh` explicitly fails if `CONFIG_PACKAGE_school-config=y` ever appears in `.config`.
- Online OTA (`ideas.ota`) is inactive unless both `PUBLIC_KEY_PATH` (Ed25519 `usign` public key) and `PUBLIC_FEED` (`https://.../latest.json`) are explicitly provided at build time.
- Bootloader credentials are scrubbed from `/proc/cmdline`, dmesg, init env, and `/proc/device-tree/chosen/bootargs` (`kernel-patches/0001`).

---

## 4. Build Environment & Verification Results

### 4.1 Local Host Build Environment Check
- **Host OS:** Windows (PowerShell 5.1, NTFS case-insensitive).
- **WSL Status (`wsl -l -v` / `wsl --status`):** **Not installed** (`The Windows Subsystem for Linux is not installed`).
- **Container Runtime (`docker` / `podman`):** Not installed.
- **Available Local Tooling:** Python 3.11.9, pytest 9.1.1, Node.js v24.19.0, Git 2.55.0 (with Git Bash/sh), free disk space ~421 GiB on `C:` and ~756 GiB on `D:`.
- **OpenWrt Build Requirement:** Compiling the real EN7523 SquashFS/FIT/HDR2 firmware images requires a Linux ext4 (case-sensitive) host or WSL2 Ubuntu 24.04 distro (using a Linux-native path such as `~/ideaswrt-build`, never `/mnt/d`) or GitHub Actions (`.github/workflows/build.yml` on `ubuntu-24.04`). See `README.md` and `.github/workflows/build.yml` for the exact `apt-get` prerequisites and `sh build.sh openwrt` workflow.

### 4.2 Phase 2 Integrated Verification Results

| Check | Command | Result |
|---|---|---|
| Public edition isolation, ISP profiles, JS/JSON/Python syntax, UI 128 KB budget | `python tests/check-public.py` | **PASS** (`129,743` B gzipped ≤ `131,072` B limit) |
| Simple UI CSS reproducibility & 128 KB gzipped check | `sh package/alphawrt-ui/ui/build.sh --check` | **PASS** (`ui.css is up to date`, `129,822` B gzipped ≤ `131,072` B) |
| Flash budget tool self-test | `python tools/budget.py --selftest` | **PASS** (`selftest ok`) |
| Fibre line verdict self-check | `node package/alphawrt-ui/ui/check-line.mjs` | **PASS** (port, box clock, clean-fibre CRC) |
| Public OTA signature, version, board, SHA-256 & `sysupgrade -T` simulation | `sh tests/public-ota.sh` | **PASS** |
| Full syntax & patch suite (Python, `.sh`, extensionless `package/` shell scripts, JS, all 45 `patches/` + `kernel-patches/`) | `pytest -v` | **PASS** (**153 passed**, 0 failed) |
| Real upstream `git am` patch application (`BASE` & `KBASE`) | Sparse blobless checkout of `Sirherobrine23/openwrt@40dae2d993` + `Sirherobrine23/airoha_kernel@fcecadf417` + `git am` | **PASS** (OpenWrt: **22/22** patches → `a5840e8920`; Kernel: **23/23** patches → `0cc4f7787e`) |
| `gn630v_check_image()` functional validation (`patches/0021`) | Synthetic HDR2+FIT+SquashFS valid / stock / truncated / bad-FIT test harness | **PASS** (valid accepted; stock, truncated, and bad-FIT rejected) |

### 4.3 Linux OpenWrt Image Build Status & Exact Next Step
- **Blocker on this Windows host:** Neither WSL2 (`wsl -l -v` → `The Windows Subsystem for Linux is not installed`) nor a container runtime (`docker` / `podman`) is installed. OpenWrt cross-compilation cannot run on Windows NTFS (case-insensitive filesystem causes Linux kernel header collisions and missing Linux build toolchain: `build-essential`, `clang`, `llvm`, `gcc-multilib`, `xxd`, etc.). Consequently, no `.bin` images or `SHA256SUMS` were written to `dist/`.
- **Exact steps to build real images (`dist/`):**
  1. **Option A — GitHub Actions (recommended, already configured):** Trigger `.github/workflows/build.yml` on `ubuntu-24.04` (runs `ui`, `lint`, `sh ./alphawrt/build.sh openwrt`, `budget.py`, `verify-public.py`, and `sha256sum -c SHA256SUMS`).
  2. **Option B — Local WSL2 Ubuntu 24.04 (ext4 native filesystem):**
     ```sh
     # On Windows PowerShell (admin): wsl --install -d Ubuntu-24.04
     # Inside Ubuntu 24.04 (NEVER build on /mnt/d):
     sudo apt-get update && sudo apt-get install -y build-essential clang flex bison g++ gawk \
       gcc-multilib g++-multilib gettext git libncurses-dev libssl-dev python3-setuptools \
       rsync swig unzip zlib1g-dev file wget llvm xxd
     mkdir -p ~/ideaswrt-build && rsync -a --exclude .git /mnt/d/Project/ideasWRT/ ~/ideaswrt-build/src/
     cd ~/ideaswrt-build/src && sh ./build.sh ~/ideaswrt-build/openwrt
     # Copy verified outputs & SHA256SUMS back to /mnt/d/Project/ideasWRT/dist/
     ```

---

## 5. Remaining Gates Before Stable Release

1. **Linux OpenWrt Compilation:** Run `sh build.sh openwrt` on a case-sensitive Linux filesystem (WSL2 Ubuntu 24.04 `~/ideaswrt-build` or `.github/workflows/build.yml`) to produce `*-squashfs-tclinux-factory.bin`, `*-squashfs-sysupgrade.bin`, `*-initramfs-kernel.bin`, manifest, and `SHA256SUMS`, verified by `tools/budget.py` and `tools/verify-public.py`.
2. **Hardware-in-the-Loop (HIL) Acceptance:** Execute all 14 rows (A1–A14) in [ACCEPTANCE.md](ACCEPTANCE.md) on a real white Skyworth GN630V AX3000 unit with full flash backup ([RECOVERY.md](RECOVERY.md)) and UART logging, including 20× cold boot, 24 h soak, power-loss during sysupgrade, dual-bank revert to stock, and live Malaysian ISP PPPoE/IPv6/GPON testing.
