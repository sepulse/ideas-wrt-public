#!/bin/sh
# Development loop: copy the Simple UI onto a box's overlay over SSH (wiped by
# the next sysupgrade). ui/deploy.sh [ssh-host], default gn630v.
#
# Standalone command to deploy the Wi-Fi backend and ACL if deploying separately:
#   tar -C repo/ideaswrt/package/luci-app-ideaswrt/root -czf - \
#     usr/libexec/rpcd/ideaswrt.wifi usr/share/rpcd/acl.d/ideaswrt-wifi.json | \
#     ssh gn630v 'tar xzf - -C / && chmod 755 /usr/libexec/rpcd/ideaswrt.wifi && /etc/init.d/rpcd reload'
set -eu
cd "$(dirname "$0")/../root"

# one session on the board at a time (WORKLOG.md claims): refuse while someone else holds a GN630V claim
LOG="$PWD/../../../../../WORKLOG.md"
[ -f "$LOG" ] || { echo "deploy.sh: can't find WORKLOG.md at $LOG, not deploying" >&2; exit 1; }
if true && sed -n '/^## In progress/,/^## [0-9]/p' "$LOG" | grep -i '^- \*\*GN630V' | grep -qvE 'WS1|Kraze'; then
	echo "deploy.sh: someone else holds the GN630V in WORKLOG.md, not deploying:" >&2
	sed -n '/^## In progress/,/^## [0-9]/p' "$LOG" | grep -i '^- \*\*GN630V' | grep -vE 'WS1|Kraze' | cut -c1-160 >&2
	exit 1
fi

HOST="${1:-gn630v}"
LUCI_ROOT="../../luci-app-ideaswrt/root"

set -- www/ideaswrt usr/libexec/ideaswrt-ui usr/share/rpcd/acl.d/ideaswrt-ui.json
if [ -f "$LUCI_ROOT/usr/libexec/rpcd/ideaswrt.wifi" ]; then
	set -- "$@" -C "$LUCI_ROOT" usr/libexec/rpcd/ideaswrt.wifi
fi
if [ -f "$LUCI_ROOT/usr/share/rpcd/acl.d/ideaswrt-wifi.json" ]; then
	set -- "$@" -C "$LUCI_ROOT" usr/share/rpcd/acl.d/ideaswrt-wifi.json
fi
if [ -f "$LUCI_ROOT/usr/libexec/rpcd/ideaswrt-homelab" ]; then
	set -- "$@" -C "$LUCI_ROOT" usr/libexec/rpcd/ideaswrt-homelab
fi
if [ -f "$LUCI_ROOT/usr/share/rpcd/acl.d/ideaswrt-homelab.json" ]; then
	set -- "$@" -C "$LUCI_ROOT" usr/share/rpcd/acl.d/ideaswrt-homelab.json
fi

COPYFILE_DISABLE=1 tar --no-xattrs -czf - --exclude '._*' --exclude .DS_Store "$@" |
	ssh "$HOST" 'tar xzf - -C / && rm -f /www/._ideaswrt /www/ideaswrt/._* /www/ideaswrt/*/._* /usr/libexec/._ideaswrt-ui /usr/libexec/rpcd/._ideaswrt.wifi /usr/share/rpcd/acl.d/._ideaswrt-wifi.json /usr/share/rpcd/acl.d/._ideaswrt-ui.json && chown -R root:root /www/ideaswrt /usr/libexec/ideaswrt-ui && chmod 755 /usr/libexec/ideaswrt-ui/flash && ([ ! -f /usr/libexec/rpcd/ideaswrt.wifi ] || (chown root:root /usr/libexec/rpcd/ideaswrt.wifi && chmod 755 /usr/libexec/rpcd/ideaswrt.wifi)) && ([ ! -f /usr/libexec/rpcd/ideaswrt-homelab ] || (chown root:root /usr/libexec/rpcd/ideaswrt-homelab && chmod 755 /usr/libexec/rpcd/ideaswrt-homelab)) && ([ ! -f /usr/share/rpcd/acl.d/ideaswrt-wifi.json ] || chown root:root /usr/share/rpcd/acl.d/ideaswrt-wifi.json) && ([ ! -f /usr/share/rpcd/acl.d/ideaswrt-homelab.json ] || chown root:root /usr/share/rpcd/acl.d/ideaswrt-homelab.json) &&
		ID=$(date +%s); rm -rf /www/ideaswrt/b; mkdir /www/ideaswrt/b; ln -s .. /www/ideaswrt/b/$ID; echo $ID > /www/ideaswrt/build.txt;
		cp /www/ideaswrt/index.html /www/index.html && /etc/init.d/rpcd reload && echo deployed'
