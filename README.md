# IDEAS WRT Public 1.0.0-public-rc1

[ideaskuching.org/ideasWRT](https://ideaskuching.org/ideasWRT)

Calon keluaran awam untuk Skyworth GN630V AX3000 putih, EN7523. Kod sumber ini belum melalui binaan imej Linux atau ujian perkakasan. Jangan gunakan arkib sumber sebagai fail flash. Jangan gunakan pada model 2.5G. Jangan pindahkan konfigurasi atau sandaran daripada edisi sekolah.

Projek ini berasingan daripada edisi sekolah. Ia menggunakan antara muka IDEAS WRT, pangkalan OpenWrt dan patch IDEAS WRT dari salinan kerja berasaskan 2795024c78b93c6ce2710d0be4df45ba5eff955a. Lesen asal dan pengepala setiap fail terpakai. Rujuk [LICENSE](LICENSE).

Lihat [audit sebelum binaan](docs/PUBLIC-AUDIT.md) untuk keputusan ujian dan semakan sebelum flash.

## Ciri calon keluaran

- Tiada konfigurasi sekolah, akaun admin sekolah, kunci atau sambungan HQ, Watchcat sekolah atau reboot mingguan sekolah. WireGuard biasa kekal di Lanjutan.
- Pautan rasmi pada halaman log masuk dan penciptaan kata laluan. Jika peranti baharu menerima log masuk kosong, UI meminta kata laluan pentadbir sebelum memaparkan tetapan. Ini langkah UI. Sediakan peranti secara berasingan sebelum menyambung WAN atau LAN berkongsi.
- Smart Connect pada Quick Setup, Manual dan dashboard berkongsi nama serta kata laluan Wi-Fi. Apabila diasingkan, nama lalai menggunakan akhiran -2.4G dan -5G. Nama tersuai yang berbeza dikekalkan.
- Quick Setup Basic mengasingkan transaksi WAN daripada Wi-Fi. Pengesahan UCI membuktikan sambungan pengurusan masih berfungsi. Uji akses Internet secara berasingan.
- Pilih [profil ISP Malaysia](docs/ISP-MALAYSIA.md), jenis sambungan, PPPoE dan penyedia DNS dalam Quick Setup → Internet. Di dashboard, buka Internet (WAN) → Sambungan atau DNS dalam mod Basic dan Advanced. Profil ISP ialah tetapan permulaan. Semak VLAN yang diperlukan pada sambungan anda sebelum menyimpan. AP dan Bridge menggunakan pengurusan DNS pada router utama.
- Keluaran awam mempunyai ruang nama ubus ideas.ota, kunci, penamaan versi dan semakan imej tersendiri. OTA dalam talian tidak aktif pada binaan tanpa kunci dan URL.

## Binaan dan ujian

Gunakan hos Linux dengan sistem fail peka huruf besar kecil. Kebergantungan Ubuntu dan langkah binaan terdapat dalam [.github/workflows/build.yml](.github/workflows/build.yml). Gunakan direktori kerja kosong khusus untuk OpenWrt. Skrip binaan menetapkan semula checkout di direktori sasaran.

```sh
python3 tests/check-public.py
sh tests/public-ota.sh
node package/ideaswrt-ui/ui/check-line.mjs
sh package/ideaswrt-ui/ui/build.sh --check
sh build.sh openwrt
```

Hasil binaan Linux akan berada di `openwrt/bin/targets/airoha/en7523/`. Skrip memeriksa saiz kernel dan rootfs, manifest pakej, pengepala dan kandungan imej sebelum menjana SHA256SUMS. CI menyimpan imej dan SHA256SUMS sebagai artifak. Tiada langkah menerbitkan atau memuat naik firmware ke router.

## Polisi kemas kini awam

Untuk mengaktifkan OTA pada binaan, sediakan PUBLIC_KEY_PATH sebagai laluan mutlak kepada kunci awam usign, serta PUBLIC_FEED sebagai URL HTTPS berakhir dengan /latest.json. Gunakan saluran khusus untuk edisi awam. Jangan letakkan kunci peribadi dalam repositori atau imej. URL laman projek yang dipaparkan pada halaman log masuk bukan URL manifest.

Manifest JSON perlu mempunyai medan board bernilai skyworth,gn630v, edition bernilai public, version dalam format X.Y.Z-public, released, notes, sysupgrade_url HTTPS berakhir dengan gn630v…sysupgrade.bin, dan sha256 dalam 64 digit heksadesimal huruf kecil. Tandatangani bait tepat fail latest.json dan sediakan tandatangan usign bersebelahan sebagai latest.json.sig. Tandatangan dan padanan model disemak sebelum menawarkan kemas kini. Perubahan manifest dalam cache selepas pengguna membuka pengesahan membatalkan permintaan lama. Imej mesti lulus SHA-256 dan sysupgrade -T sebelum pemasangan. Status kerja di /tmp hilang selepas reboot. UI menyemak semula versi sasaran selepas log masuk.

## Syarat keluaran stabil

1. Bina di Linux, sahkan manifest pakej dan saiz flash, kemudian lakukan ujian [penerimaan perkakasan](docs/ACCEPTANCE.md) serta [pemulihan](docs/RECOVERY.md). Prosedur warisan perlu dipadankan dengan model sebenar.
2. Uji pemasangan bersih dan reboot pada unit ujian. Sahkan login, DHCP, IPv6, Wi-Fi, DNS, WAN Ethernet, GPON, Bridge, dan pemulihan apabila WAN gagal. Jangan anggap konfigurasi AP edisi lain serasi.
3. Sebelum mengaktifkan OTA, uji kunci usign sebenar, tandatangan salah, imej rosak, pertukaran manifest, pemulihan bank dan pengesahan versi selepas reboot. Jika RC dibina tanpa kunci, beralih kepada imej bertandatangan melalui laluan pemasangan manual yang disahkan.
4. Hanya selepas keputusan direkodkan, tetapkan CONFIG_VERSION_NUMBER kepada 1.0.0-public, bina semula dan sahkan imej akhir serta SHA256SUMS. Belum ada imej stabil dalam folder ini.
