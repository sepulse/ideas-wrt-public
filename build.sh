#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Build IDEAS WRT Public for the Skyworth GN630V: Sirherobrine23's airoha OpenWrt
# branch at a pinned commit plus patches/, on his airoha_all kernel (open
# GPON stack, net/xpon) at a pinned commit plus kernel-patches/. Needs the
# OpenWrt build prerequisites and a case-sensitive filesystem (see README.md).
#
#   ./build.sh [openwrt-dir]      default: ./openwrt
#
# Images end up in <openwrt-dir>/bin/targets/airoha/en7523/:
#   *-squashfs-tclinux-factory.bin   install from the stock web UI
#   *-squashfs-sysupgrade.bin        upgrade from IDEAS WRT
#   *-initramfs-kernel.bin           RAM boot over U-Boot TFTP (docs/INSTALL.md)
set -eu

BASE=40dae2d99323675511c85f2830b36133158cf448
# the OpenWrt main commit BASE sits on: names the build r<main>+<ours>-<main>
MAIN=936a9a06c837b2a2fdf322ce63714341e5362270
# GitHub mirror of sirherobrine23.com.br/airoha/openwrt (same commits, faster)
TREE=https://github.com/Sirherobrine23/openwrt.git
KBASE=fcecadf4175c4cf6b98b93d613755402fafefdb5
KTREE=https://github.com/Sirherobrine23/airoha_kernel.git
HERE=$(cd "$(dirname "$0")" && pwd)
DIR=${1:-openwrt}
PUBLIC_KEY_PATH=${PUBLIC_KEY_PATH:-}
PUBLIC_FEED=${PUBLIC_FEED:-}
case "$PUBLIC_KEY_PATH" in ''|/*) ;; *) PUBLIC_KEY_PATH="$PWD/$PUBLIC_KEY_PATH" ;; esac
GIT_AM="git -c user.name=IDEASWRT -c user.email=build@ideaswrt.invalid am -q --committer-date-is-author-date"

[ -d "$DIR/.git" ] || git clone "$TREE" "$DIR"
cd "$DIR"
git cat-file -e "$BASE^{commit}" 2>/dev/null || git fetch -q "$TREE" "$BASE"
# -f: a previous run leaves the voice nodes appended to the board dts
git checkout -q -f -B ideaswrt "$BASE"
# Same patches give the same commits, so the same SOURCE_DATE_EPOCH (the
# last commit's date) and revision on every machine
$GIT_AM "$HERE"/patches/*.patch
# Align GN630V bank MTD partition labels with IDEAS WRT preinit/sysupgrade
# (matched by exact NAND offsets; preserves HEAD timestamp for reproducible builds)
python3 - target/linux/airoha/dts/en7523-skyworth_gn630v.dts <<'PY'
import re, sys
from pathlib import Path

p = Path(sys.argv[1])
text = p.read_text("utf-8")
labels = (
	("6c0000", "ideaswrt_rootfs"),
	("16c0000", "ideaswrt_data"),
	("26c0000", "ideaswrt_rootfs_b"),
	("36c0000", "ideaswrt_data_b"),
)
for off, name in labels:
	pat = re.compile(rf'(partition@{off}\s*\{{[^{{}}]*?label\s*=\s*")[^"]+(")', re.S)
	text, n = pat.subn(rf'\g<1>{name}\g<2>', text, count=1)
	if n != 1:
		raise SystemExit(f"Failed to update partition@{off} label in {p}")
for _, name in labels:
	if f'label = "{name}";' not in text:
		raise SystemExit(f"Missing label {name} in {p}")
p.write_text(text, encoding="utf-8", newline="\n")
PY
DTS_DATE=$(git log -1 --format=%cI)
git diff --quiet target/linux/airoha/dts/en7523-skyworth_gn630v.dts || \
	GIT_AUTHOR_DATE="$DTS_DATE" GIT_COMMITTER_DATE="$DTS_DATE" \
	git -c user.name=IDEASWRT -c user.email=build@ideaswrt.invalid \
	commit -q -m "airoha: en7523: gn630v: name bank MTD partitions for IDEAS WRT" \
	target/linux/airoha/dts/en7523-skyworth_gn630v.dts
git branch -q -f openwrt-main "$MAIN"
git branch -q -u openwrt-main
git config core.abbrev 10

# The kernel: airoha_all with kernel-patches/, in airoha-kernel/ inside the
# tree. OpenWrt archives it from CONFIG_KERNEL_GIT_CLONE_URI at
# CONFIG_KERNEL_GIT_REF and applies no target patches to it. The URI is
# relative to tmp/dl, where the clone runs, so no build path ends up in
# LINUX_VERSION; the same patches give the same commit, so the same ref.
[ -d airoha-kernel/.git ] || git clone -q --no-checkout "$KTREE" airoha-kernel
git -C airoha-kernel cat-file -e "$KBASE^{commit}" 2>/dev/null || git -C airoha-kernel fetch -q "$KTREE" "$KBASE"
git -C airoha-kernel checkout -q -f -B ideaswrt "$KBASE"
(cd airoha-kernel && $GIT_AM "$HERE"/kernel-patches/*.patch)
KREF=$(git -C airoha-kernel rev-parse HEAD)
# Note: OpenNPU (the NPU firmware) builds with GCC and binutils forks that
# only sirherobrine23.com.br serves, where a full clone takes hours. With
# $SRC_MIRROR/{gcc,binutils,OpenNPU}.git (tools/seed-src-mirror.sh) the
# build clones those instead; without it the build downloads them as usual.
SRC_MIRROR=${SRC_MIRROR:-$HOME/.cache/ideaswrt-src}
if [ -d "$SRC_MIRROR/gcc.git" ]; then
	n=0
	for r in gcc binutils OpenNPU; do
		[ -d "$SRC_MIRROR/$r.git" ] || continue
		export GIT_CONFIG_KEY_$n="url.$SRC_MIRROR/$r.git.insteadOf" GIT_CONFIG_VALUE_$n="https://sirherobrine23.com.br/airoha/$r.git"
		n=$((n + 1))
	done
	export GIT_CONFIG_COUNT=$n
fi

# IDEAS WRT's own packages go inside the tree (not a linked feed), so the
# images carry no path from the build machine. They aren't in git, so they
# take the tree's date instead of the checkout time.
rm -rf package/ideaswrt && cp -R "$HERE/package" package/ideaswrt
# Restore executable modes and the theme links when building a Windows source copy.
python3 "$HERE/tools/stage-public.py" package/ideaswrt
for p in package/ideaswrt/*/; do git log -1 --format=%ct > "$p/version.date"; done
# The NPU runs OpenNPU, built from source (airoha-en7523-npu-firmware);
# the stock NPU blobs no longer go into the image.
rm -rf files
if [ -n "$PUBLIC_KEY_PATH" ] || [ -n "$PUBLIC_FEED" ]; then
	case "$PUBLIC_FEED" in https://*/latest.json) ;; *) echo "Invalid PUBLIC_FEED" >&2; exit 1 ;; esac
	python3 "$HERE/tools/stage-public.py" --public-key "$PUBLIC_KEY_PATH"
	dst=package/ideaswrt/ideaswrt-ui/root/usr/share/ideas-public
	mkdir -p "$dst"
	cp "$PUBLIC_KEY_PATH" "$dst/release.pub"
	printf '%s\n' "$PUBLIC_FEED" > "$dst/feed"
fi
cp "$HERE/config/feeds.conf" feeds.conf
./scripts/feeds update -a
mkdir -p feeds/packages/libs/giflib/patches
cp "$HERE/feed-patches/giflib-990-target-is-linux.patch" feeds/packages/libs/giflib/patches/
mkdir -p feeds/telephony/net/baresip/patches
cp "$HERE/feed-patches/baresip-990-plain-contact-user.patch" feeds/telephony/net/baresip/patches/
# Note: on macOS the host glib2 tools don't link without libiconv named
if [ "$(uname)" = Darwin ] && ! grep -q liconv feeds/packages/libs/glib2/Makefile; then
	sed -i '/^MESON_HOST_ARGS += \$(COMP_ARGS)/a\
HOST_LDFLAGS += -liconv\
MESON_HOST_ARGS += -Dobjc_link_args="-L$(STAGING_DIR_HOSTPKG)/lib -liconv"' feeds/packages/libs/glib2/Makefile
fi
# Phone (TEL port) SIP stack: libre and baresip on mbedtls, which the image
# already carries, instead of OpenSSL, and baresip without its WAV sounds
# (the SLIC makes the line tones). Saves ~2.5 MB of flash.
grep -q USE_MBEDTLS=ON feeds/telephony/libs/re/Makefile || sed -i \
	-e 's/DEPENDS:=+libopenssl +zlib/DEPENDS:=+libmbedtls +zlib/' \
	-e '/^define Package\/libre$/i CMAKE_OPTIONS += -DUSE_OPENSSL=OFF -DUSE_MBEDTLS=ON' \
	-e '/^define Package\/libre$/i TARGET_LDFLAGS += -lmbedcrypto' feeds/telephony/libs/re/Makefile
grep -q USE_MBEDTLS=ON feeds/telephony/net/baresip/Makefile || sed -i \
	-e '/share\/baresip/d' \
	-e '/^CMAKE_OPTIONS += -DMODULES/i CMAKE_OPTIONS += -DUSE_OPENSSL=OFF -DUSE_MBEDTLS=ON' feeds/telephony/net/baresip/Makefile
# Ensure dnsproxy respawns indefinitely on crash instead of stopping after 5 retries
if [ -f feeds/packages/net/dnsproxy/files/dnsproxy.init ]; then
	grep -q 'procd_set_param respawn 3600 5 0' feeds/packages/net/dnsproxy/files/dnsproxy.init || \
		sed -i 's/^[[:space:]]*procd_set_param respawn$/\tprocd_set_param respawn 3600 5 0/' \
			feeds/packages/net/dnsproxy/files/dnsproxy.init
	grep -q 'procd_set_param respawn 3600 5 0' feeds/packages/net/dnsproxy/files/dnsproxy.init || {
		echo "Failed to patch dnsproxy respawn" >&2; exit 1
	}
fi
# every feed package gn630v.config selects, or defconfig silently drops it
./scripts/feeds install luci dnsproxy luci-proto-wireguard qrencode usteer luci-app-usteer \
	htop cgi-io sqm-scripts luci-app-sqm etherwake ddns-scripts

cp "$HERE/config/gn630v.config" .config
printf 'CONFIG_DEVEL=y\nCONFIG_KERNEL_GIT_CLONE_URI="../../airoha-kernel"\nCONFIG_KERNEL_GIT_REF="%s"\n' "$KREF" >> .config
# The TEL port's FXS driver (airoha_voip with the Silicon Labs ProSLIC API)
# is proprietary: official images may carry it, but it is not distributed. Put its
# checkout at voip/airoha_voip and the board's voice nodes at
# voip/gn630v-voice.dtsi; without them the build works, and the Phone page
# says the port isn't ready.
if [ -d "$HERE/voip/airoha_voip" ] && [ -f "$HERE/voip/gn630v-voice.dtsi" ]; then
	sh "$HERE/voip/airoha_voip/tools/install-openwrt.sh" .
	rm -rf package/network/services/asterisk-chan-en75xx
	cat "$HERE/voip/gn630v-voice.dtsi" >> target/linux/airoha/dts/en7523-skyworth_gn630v.dts
	printf 'CONFIG_PACKAGE_%s=y\n' kmod-en75xx-slic-si3219x en75xx-proslic-firmware en75xx-fxs-bench-test >> .config
fi
# bridger's BPF program is built with the host clang/llc: on macOS that is
# Homebrew's llvm, which isn't on PATH (on Linux, the distribution's clang
# and llvm packages are)
if [ "$(uname)" = Darwin ]; then
	echo "CONFIG_BPF_TOOLCHAIN_HOST_PATH=\"$(brew --prefix llvm)\"" >> .config
	# the host golang-bootstrap doesn't build on macOS: use Homebrew's Go
	echo "CONFIG_GOLANG_EXTERNAL_BOOTSTRAP_ROOT=\"$(brew --prefix go)/libexec\"" >> .config
	echo "# CONFIG_GOLANG_BUILD_BOOTSTRAP is not set" >> .config
fi
make defconfig
grep -qx 'CONFIG_TARGET_airoha_en7523_DEVICE_skyworth_gn630v=y' .config || {
	echo "Missing GN630V target" >&2; exit 1
}
for pkg in ideaswrt-ui luci-app-ideaswrt luci-theme-ideaswrt ideaswrt-synproxy dnsproxy odhcpd-ipv6only usign ca-bundle jsonfilter uclient-fetch etherwake ddns-scripts; do
	grep -qx "CONFIG_PACKAGE_$pkg=y" .config || { echo "Missing $pkg" >&2; exit 1; }
done
if grep -qx 'CONFIG_PACKAGE_school-config=y' .config; then exit 1; fi
make -j"$(getconf _NPROCESSORS_ONLN)"
# flash budget: kernel, rootfs and package sizes against the 0.3.0 base
python3 "$HERE/tools/budget.py" .
python3 "$HERE/tools/verify-public.py" bin/targets/airoha/en7523
