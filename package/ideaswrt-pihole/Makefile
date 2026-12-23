#
# IDEAS WRT glue for Pi-hole: on/off with Hagezi presets, dnsmasq hand-over,
# gravity in RAM, the `pihole` command, rpcd backend and a LuCI page.
#
# This is free software, licensed under the GNU General Public License v2.
# usr/share/pihole/*.sql are from Pi-hole (EUPL-1.2).
#

include $(TOPDIR)/rules.mk

PKG_NAME:=ideaswrt-pihole
PKG_VERSION:=1
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-only

include $(INCLUDE_DIR)/package.mk

define Package/ideaswrt-pihole
  SECTION:=net
  CATEGORY:=Network
  TITLE:=Pi-hole for IDEAS WRT (off by default)
  DEPENDS:=+pihole-ftl +rpcd-mod-ucode +uclient-fetch +ca-bundle
  PKGARCH:=all
endef

define Package/ideaswrt-pihole/conffiles
/etc/config/pihole
/etc/pihole/pihole.toml
/etc/pihole/lists.db
endef

define Build/Compile
endef

define Package/ideaswrt-pihole/install
	$(CP) ./root/* $(1)/
endef

$(eval $(call BuildPackage,ideaswrt-pihole))
