# Audit sebelum binaan IDEAS WRT Public RC1

**Calon untuk binaan Linux. Belum disahkan untuk flash atau keluaran stabil.**

Skop hanya untuk Skyworth GN630V AX3000 putih, EN7523. Semak varian fizikal pada label. Varian 2.5G dan edisi sekolah berada di luar skop. Nota pemasangan IDEAS WRT diwarisi daripada projek asal dan perlu disahkan pada unit ujian yang sepadan.

## Hasil audit sumber dan simulasi tempatan

| Bahagian | Keputusan |
|---|---|
| Quick Setup Advanced / Manual | Tujuh senario Chrome lulus. Jalur berasingan, urutan radio terbalik, gabungan, satu jalur, gabung semula, Bahasa Melayu dan radio dimatikan pada konfigurasi sedia ada. Ujian meliputi nama pendua, sunting dari Review dan operasi UCI simulasi. |
| Smart Connect | Manual menggunakan editor yang sama dengan Basic dan dashboard. Draf gabungan dan berasingan disimpan dalam memori. Akhiran -2.4G dan -5G mengikut jalur sebenar. Smart Connect menggabungkan nama dan kata laluan. Band steering mempunyai kawalan berasingan. |
| Dashboard dan Quick Setup Basic | Lima senario dashboard dan empat senario Basic lulus. Termasuk semakan nama unik, had bait UTF-8, input tersuai dan jalur yang dimatikan. |
| Internet | Pilihan ISP dan DNS diuji di WAN, Quick Setup dan Manual termasuk paparan Bahasa Melayu. Simulasi PPPoE Unifi, VLAN, pertukaran profil, DNS Quad9 dan penolakan DNS tidak sah lulus. Sambungan ISP fizikal masih perlu diuji. |
| DNS dan OTA | Ujian pelayar simulasi lulus termasuk DNS tersuai, AP, Bridge, pembatalan, ralat OTA dan sambungan semula. Ujian shell OTA menggunakan simulasi tandatangan dan sysupgrade. OTA dalam talian tidak dikonfigurasi secara lalai. |
| Pemeriksaan sumber | Pengasingan edisi, modul, sintaks JS, JSON, Python dan shell diperiksa. Susunan laporan bajet kini konsisten apabila dua pakej mempunyai perubahan saiz sama. Semakan line.js, peta OMCI dan ujian kendiri bajet lulus. Git dapat membaca format 44 patch. Penerapan terhadap repositori huluan belum diuji. |
| Antara muka | CSS binaan tempatan Tailwind 4.3.3 sepadan bait demi bait. Saiz gzip UI dalam had 131072 bait. Semakan Linux menggunakan binari dipinkan masih perlu dijalankan. |
| Pemeriksa imej | Sampel sintetik lulus. Sampel dengan pakej sekolah, pakej hilang, imej RAM kosong, imej terpotong, tiada data tambahan sysupgrade atau kandungan berlainan ditolak. |

## Profil internet Malaysia

51 pilihan profil diperiksa melalui simulasi dashboard WAN, Quick Setup Basic, Manual Ethernet dan GPON. Ujian menyemak protokol, nilai VLAN, paparan PPPoE dan lebar skrin. Operasi tulis UCI simulasi termasuk Maxis 621 dan 11, Celcom 623, Digi 629 dan Astro 630. Ini tidak mengesahkan penerimaan oleh ISP. Lihat [rujukan profil](ISP-MALAYSIA.md).

## Sebelum menggunakan imej

1. Semak SHA-256 arkib sumber dan bina dalam direktori Linux baharu pada sistem fail peka huruf besar kecil. Ikut [README](../README.md). Skrip build.sh menetapkan semula checkout sasaran.
2. Pastikan build.sh berjaya termasuk budget.py dan verify-public.py. Semak sasaran, versi dan manifest yang dihasilkan. Had projek ialah kernel 6 MiB dan rootfs 14 MiB. Jalankan **sha256sum -c SHA256SUMS** dalam openwrt/bin/targets/airoha/en7523.
3. Pemeriksa menyemak HDR2, CRC, FIT dan lokasi SquashFS pada imej factory. Ia membandingkan kandungan sysupgrade dengan factory dan mengesan kehadiran data tambahan, tanpa mentafsir metadata tersebut. Untuk RAM boot ia menyemak magic FIT sahaja. Semakan keserasian peranti dan ujian but sebenar masih diperlukan.
4. Lengkapkan prasyarat [ujian penerimaan](ACCEPTANCE.md) dan [pemulihan](RECOVERY.md). Sahkan sandaran penuh unit, akses UART, bank stok dan laluan pemulihan dahulu. Gunakan LAN untuk ujian Manual. Perubahan rangkaian dan Wi-Fi melalui Manual berkongsi transaksi dengan pemulihan automatik 90 saat. Jangan paksa pemasangan jika semakan gagal.
5. Uji persediaan awal pada rangkaian terasing, kemudian LAN, WAN Ethernet, DHCP, DNS, IPv6, pembahagian dan penggabungan SSID pada dua radio, sambungan selepas but semula, AP, GPON dan Bridge. Pastikan konfigurasi sekolah tidak dipulihkan ke edisi Public.

Tiada distro WSL dipasang pada hos Windows yang digunakan semasa audit. Binaan Linux, saiz imej sebenar, keserasian flash, ujian radio fizikal, tandatangan sebenar, GPON dan pemulihan bank belum disahkan. Tiada firmware ditulis ke router.
