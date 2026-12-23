#
# IDEAS WRT Simple UI: the everyday pages at http://<box>/, with LuCI kept as
# Advanced at /cgi-bin/luci/. Static HTML, ES modules and one CSS file built
# ahead of time by ui/build.sh (the compiled root/www/ideaswrt/ui.css is
# committed, so the build needs nothing new). See SIMPLE-UI.md.
#
# This is free software, licensed under the GNU General Public License v2.
#

include $(TOPDIR)/rules.mk

PKG_NAME:=ideaswrt-ui
PKG_VERSION:=0.3.0
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-only

include $(INCLUDE_DIR)/package.mk

define Package/ideaswrt-ui
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=IDEAS WRT Simple UI
  DEPENDS:=+luci-app-ideaswrt +rpcd +uhttpd +uhttpd-mod-ubus
  PKGARCH:=all
endef

define Package/ideaswrt-ui/description
  Phone-first everyday pages (Home, Wi-Fi, Devices, Fibre, System, VPN,
  Quick Setup) on top of the IDEAS WRT rpcd backend, sharing LuCI's login.
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
endef

define Build/Compile
endef

define Package/ideaswrt-ui/install
	$(CP) ./root/* $(1)/
	chmod 0755 $(1)/usr/libexec/rpcd/ideas.ota $(1)/usr/libexec/rpcd/ideas.tools $(1)/usr/libexec/ideaswrt-ui/flash $(1)/usr/libexec/ideaswrt-ui/wifi-sched $(1)/usr/libexec/ideaswrt-ui/block
	ID=$$$$(cd ./root/www/ideaswrt && find . -type f | LC_ALL=C sort | xargs cat | md5sum | cut -c1-12); \
		echo $$$$ID > $(1)/www/ideaswrt/build.txt; \
		mkdir -p $(1)/www/ideaswrt/b; \
		ln -s .. $(1)/www/ideaswrt/b/$$$$ID
endef

define Package/ideaswrt-ui/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || { cp /www/ideaswrt/index.html /www/index.html; /etc/init.d/rpcd reload; }
endef

$(eval $(call BuildPackage,ideaswrt-ui))
