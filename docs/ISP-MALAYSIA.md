# Profil Internet gentian Malaysia

Buka **Quick Setup → Internet** atau **Internet (WAN) → Connection**. Untuk gentian terus ke port PON, gunakan **Advanced / Manual → GPON**. Pilih mengikut rangkaian akses dan akaun anda. Semak profil WAN Internet pada router lama atau sahkan dengan ISP. Jenis sambungan dan ID VLAN boleh diubah sebelum disimpan. Profil ini tidak menetapkan kelayakan GPON, IPTV, telefon atau pengurusan jauh.

| Profil | Jenis | VLAN Internet | Rujukan dan batasan |
|---|---|---:|---|
| Unifi TM | PPPoE | 500 | [D-Link](https://global.dlink.com.sg/faq/faq_pdfs/DIR-619L/TM-and-Maxis-Setup-DIR-619L-v1.0.pdf#page=2) |
| Maxis Fibre melalui TM | PPPoE | 621 | [D-Link](https://global.dlink.com.sg/faq/faq_pdfs/DIR-619L/TM-and-Maxis-Setup-DIR-619L-v1.0.pdf#page=2), [Fortinet](https://community.fortinet.com/fortigate-3/technical-tip-setup-maxis-pppoe-interface-94073) |
| Maxis Fibre, talian dengan VLAN 11 | PPPoE | 11 | [Linksys](https://downloads.linksys.com/support/assets/qig/Velop%20Installation%20Guide%20Malaysia.pdf#page=2) dan [laporan rangkaian Maxis](https://forum.lowyat.net/topic/5189222/all). [Maxis](https://www.maxis.com.my/en/faq/devices/home-internet/devices/) meminta pengguna mengesahkan mod VLAN dengan khidmat pelanggan. |
| CelcomDigi, akaun Celcom melalui TM | PPPoE | 623 | [Panduan pemasangan RN685](https://www.manuallib.com/download/2023-11-03/SKYWORTH%20RN685%20%E7%94%A8%E6%88%B7%E6%89%8B%E5%86%8C.pdf#page=18), [Kaira Malaysia](https://kairaglobal.com.my/pages/frequently-asked-questions-faqs) |
| CelcomDigi, akaun Digi melalui TM | PPPoE | 629 | [Webstation](https://kb.webstation.my/docs/malaysia-vlan-setting-at-router-fiber/), [Kaira Malaysia](https://kairaglobal.com.my/pages/frequently-asked-questions-faqs) |
| Celcom Home melalui Allo, SACOFA atau CTSB | PPPoE | 101 | [Jadual pemasang RN685](https://www.manuallib.com/download/2023-11-03/SKYWORTH%20RN685%20%E7%94%A8%E6%88%B7%E6%89%8B%E5%86%8C.pdf#page=18), [pengalaman pengguna Allo](https://forum.lowyat.net/topic/5368591/all). Semak dahulu untuk pelan perniagaan. |
| Astro Fibre melalui TM | PPPoE | 630 | [Laporan pengguna yang berjaya](https://forum.lowyat.net/topic/5495374). Belum disahkan secara rasmi oleh Astro. Pakej lama Astro bersama Maxis boleh berbeza. |
| TIME, Ethernet tanpa tag | PPPoE | Kosong | [TIME](https://www.time.com.my/wp-content/uploads/assets/pdf/TPLinkRouter_SetupGuide_Wifi.pdf#page=3), [Linksys](https://downloads.linksys.com/support/assets/qig/Velop%20Installation%20Guide%20Malaysia.pdf#page=2). Untuk ONT yang menanggalkan tag. |
| TIME, bertag | PPPoE | 499 | [Laporan GPON](https://forum.lowyat.net/topic/4925452/%2B460). Hanya jika talian memerlukan tag ini. |
| ViewQwest melalui TM | PPPoE | 624 | [Kaira Malaysia](https://kairaglobal.com.my/pages/frequently-asked-questions-faqs), [rangkaian TM](https://forum.lowyat.net/topic/5206319/all) |
| Allo / City Broadband, Ethernet | DHCP | Kosong | [Laporan pengguna ONT](https://forum.lowyat.net/topic/5322878). Sahkan sambungan tanpa tag. |
| Allo GPON bertag | PPPoE | 990 | [Jadual komuniti GPON](https://forum.lowyat.net/topic/4925452/%2B460). Hanya jika disahkan untuk talian anda. |
| Allo GPON bertag | DHCP | 992 | [Jadual komuniti GPON](https://forum.lowyat.net/topic/4925452/%2B460). Hanya jika disahkan untuk talian anda. |
| U Mobile Fibre melalui ONT Allo | DHCP | Kosong | [Laporan pengguna](https://forum.lowyat.net/topic/5291736). Untuk Ethernet tanpa tag sahaja. |

**Kosong** bermaksud tiada tag pada peranti ini. Jangan masukkan angka 0 dalam medan VLAN. Jika modem huluan sudah mengurus log masuk, ISP menggunakan rangkaian lain atau profil tidak sepadan, pilih **Other / Manual** dan masukkan butiran yang diberikan. Untuk GPON, jika VLAN yang dikesan berlainan, semak dengan ISP dan ubah di langkah Internet sebelum menyimpan. Dalam mod Bridge dengan semua VLAN dilalukan, tetapkan PPPoE pada router luaran.

Senarai ini meliputi profil terpilih untuk internet gentian. Ia bukan direktori semua ISP, kontrak perniagaan, akses mudah alih atau variasi di setiap kawasan. Tiada pengujian sambungan fizikal dibuat untuk keluaran ini.
