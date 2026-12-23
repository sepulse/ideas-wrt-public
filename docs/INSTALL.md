# Installing IDEAS WRT

> **Do not flash this firmware on the 2.5G GN630V.** This build is for the AX3000 GN630V variant only. The 2.5G variant is untested and may be incompatible. Verify the full model/variant marking on the device label; do not guess from appearance.

Choose the image for the firmware currently running: **factory** is only for the stock web UI; **sysupgrade** is only for a running IDEAS WRT system. Never use `sysupgrade` on stock firmware.

## The easy way: stock web UI
1. Connect a computer to a LAN port and open the stock web UI.
2. System → Upgrade, choose the **firmware** type, select `*-squashfs-tclinux-factory.bin` (keep `tclinux` in the file name) and start.
3. Stock writes IDEAS WRT into the **inactive** bank, switches to it and reboots. The first boot sets up the overlay.
4. IDEAS WRT is at **http://192.168.50.1** (user `root`, no password until you set one). Using `192.168.50.1` by default avoids subnet clashes with TM Unifi (`192.168.0.1`) and MikroTik/OpenWrt (`192.168.1.1`) HQ/HUB networks.

Stock stays in the other bank. Preserve that stock bank as your rollback path. To go back: `ideaswrt-bootbank stock`, then `reboot`.

### Quick Setup: Router Mode vs Access Point (AP) Mode

On first login, **Quick Setup** starts by letting you pick the operation mode:
- **Router Mode** (default, LAN `192.168.50.1`): full gateway for Malaysian GPON/Ethernet ISPs (Unifi, Maxis, CelcomDigi, TIME, etc.) with NAT, DHCP, SQM, and DNS Director.
- **Access Point (AP) Mode**: bridges all 4 LAN ports so any port works as an uplink to an existing HQ/HUB router, disables DHCP/NAT/SQM/DNS Director, and supports either **Auto (DHCP)** with a `192.168.50.254` management fallback IP or a **Static IP** (recommended for HQ/HUB sites).

In **AP Mode** and **Ethernet WAN** modes (no GPON fibre attached), the red `LOS` and `PON` LEDs automatically turn off instead of blinking.

### TM UniFi identity

If TM supplied and provisioned the same GN630V you are flashing, open Quick Setup, choose **Unifi (TM)**, then click **Use the identity saved by the stock firmware** on the fibre identity step. It copies the identity from this box's stock configuration, so you do not need to type those identity fields. This does not configure Internet or VLAN settings; set those for your own service. Do not use this option if the GN630V was not supplied and provisioned for your line.

### Converge

Open Quick Setup and choose **Converge (Philippines)**: it sets automatic IP (DHCP) on VLAN 10, as in the stock firmware. If the stock firmware is still in the other bank, it also fills in the GPON serial and the Internet VLAN from the stock configuration, and the fibre identity step says what it filled in. Otherwise enter the GPON serial printed on the label at the back of the GN630V; on the tested line Converge accepted the unit with it. Converge did not check the PLOAM password there: the stock firmware's is blank, so you can leave it empty. The stock firmware's TR-069 management VLAN 100 is not set up.

## The developer way: UART + U-Boot (with a full backup)
Use this if you want a complete flash backup first (recommended), or the stock web UI isn't available.

1. **Get to `ECNT>`** (see [RECOVERY.md](RECOVERY.md)).
2. **RAM-boot the initramfs** with `tools/tftp_chunk_boot.py`. Nothing is written.
3. **Back up all of flash** from the RAM boot:
   ```sh
   sh tools/dump_mtd.sh backup/stock        # every partition, SHA-256 checked against the board
   ```
   Keep it somewhere safe and private: it holds your unit's calibration, identity and credentials.
4. Optionally run `tools/uboot_rehearsal.py` against the dump (non-destructive).
5. **Install** from the RAM boot, into bank A (new builds boot on `192.168.50.1`; older initramfs builds use `192.168.1.1`, and U-Boot TFTP itself stays on `192.168.1.1` per [RECOVERY.md](RECOVERY.md)):
   ```sh
   scp -O openwrt-airoha-en7523-skyworth_gn630v-squashfs-sysupgrade.bin root@192.168.50.1:/tmp/fw.bin
   ssh root@192.168.50.1 'sysupgrade -n /tmp/fw.bin'
   ```
   A RAM boot has no bank of its own, so sysupgrade installs to bank A and points the bootflag at it.
6. Watch the console: `bootflag==0 --> booting from Main Image`, `kernel@1 ... sha1+ OK`, then IDEAS WRT. On the first boot `mount_root: switching to ubifs overlay`.

## Updating
From IDEAS WRT: LuCI → System → Backup / Flash Firmware with `*-squashfs-sysupgrade.bin`, or `sysupgrade`. The running bank is upgraded in place; the other bank is never touched.

> **Upgrading from an earlier pre-rebrand test build (`7fdd403` / `1.0.0-public-rc1` with legacy package names):** perform a **clean upgrade** — uncheck **"Keep settings"** in the Web UI (or run `sysupgrade -n /tmp/fw.bin` over SSH) — so the new `192.168.50.1` LAN defaults, `ideaswrt` UCI configs, and firewall includes initialize cleanly with zero stale legacy files.

## Checking an image before flashing
```sh
python3 -I tools/check_tclinux.py <image>        # the checks U-Boot and the stock web UI do
```
