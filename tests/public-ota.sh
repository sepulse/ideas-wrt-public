#!/bin/sh
# Exercise the exact public updater functions without fetching firmware or touching a router.
set -eu
rpc=package/alphawrt-ui/root/usr/libexec/rpcd/ideas.ota
sh -n "$rpc"
functions=$(sed -n '/^relation() {/,/^if \[ "\$2" != status \]; then/{ /^if \[ "\$2" != status \]; then/!p; }' "$rpc")
scratch=$(mktemp -d)
trap 'rm -f "$scratch/functions" "$scratch/image.bin" "$scratch/task" "$scratch/log" "$scratch/release"; rmdir "$scratch"' EXIT
printf '%s\n' "$functions" > "$scratch/functions"
cd "$scratch"
. ./functions
[ "$(relation 1.0.0-public-rc1 1.0.0-public)" = newer ]
[ "$(relation 1.0.9-public 1.0.10-public)" = newer ]
[ "$(relation 1.1.0-public 1.0.15-public)" = older ]
[ "$(relation 1.0.1-public 1.0.1-public)" = same ]
for v in 1.0.0-school 1.0.1-public-rc1 1.0-public 1.00.1-public 1.1.1 1.1.1-public-extra; do
	if relation 1.0.0-public "$v"; then exit 1; fi
done
root=$PWD
board=skyworth,gn630v
current=1.0.0-public
key=fixture
printf 'mock release' > release
printf 'test' > image.bin
good=$(digest image.bin)
get() {
	case "$1" in
		board) echo "$model" ;;
		edition) echo public ;;
		version) echo 1.0.1-public ;;
		sha256) echo "$good" ;;
		sysupgrade_url) echo https://example.invalid/gn630v-sysupgrade.bin ;;
	esac
}
usign() { [ "$sig" = valid ]; }
model=$board
sig=bad
if validate release; then exit 1; fi
sig=valid
model=wrong
if validate release; then exit 1; fi
model=$board
validate release
[ "$order" = newer ]
fetch() { printf '%s' "$content" > "$2"; }
sysupgrade() { echo "$1" >> log; [ "$compatible" = yes ]; }
content=corrupt
compatible=no
if install_image; then exit 1; fi
grep -q checksum_failed task
[ ! -f log ]
content=test
if install_image; then exit 1; fi
grep -q incompatible task
[ "$(cat log)" = -T ]
compatible=yes
install_image
grep -q installing task
[ "$(tail -1 log)" = "$root/image.bin" ]
echo 'Public OTA comparison, signature gate, board, checksum and image validation simulation passed'
