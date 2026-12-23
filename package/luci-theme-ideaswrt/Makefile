#
# LuCI IDEAS WRT theme. Component styles derived from luci-theme-bootstrap.
#
# This is free software, licensed under the Apache License, Version 2.0 .
#

include $(TOPDIR)/rules.mk

LUCI_TITLE:=IDEAS WRT Theme (default)
LUCI_DEPENDS:=+luci-base

PKG_LICENSE:=Apache-2.0

# csstidy rewrites modern CSS (color-mix(), :has(), nested @supports/@media)
# into invalid rules, so ship the stylesheet as written.
LUCI_MINIFY_CSS:=0

define Build/Prepare/luci-theme-ideaswrt
	rm -rf $(PKG_BUILD_DIR)/htdocs/luci-static/ideaswrt-dark \
		$(PKG_BUILD_DIR)/htdocs/luci-static/ideaswrt-light \
		$(PKG_BUILD_DIR)/ucode/template/themes/ideaswrt-dark \
		$(PKG_BUILD_DIR)/ucode/template/themes/ideaswrt-light
	ln -s ideaswrt $(PKG_BUILD_DIR)/htdocs/luci-static/ideaswrt-dark
	ln -s ideaswrt $(PKG_BUILD_DIR)/htdocs/luci-static/ideaswrt-light
	ln -s ideaswrt $(PKG_BUILD_DIR)/ucode/template/themes/ideaswrt-dark
	ln -s ideaswrt $(PKG_BUILD_DIR)/ucode/template/themes/ideaswrt-light
endef

define Package/luci-theme-ideaswrt/postrm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || {
	uci -q delete luci.themes.IDEASWRT
	uci -q delete luci.themes.IDEASWRTDark
	uci -q delete luci.themes.IDEASWRTLight
	case "$$(uci -q get luci.main.mediaurlbase)" in
		/luci-static/ideaswrt*) uci set luci.main.mediaurlbase=/luci-static/bootstrap ;;
	esac
	uci commit luci
}
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
