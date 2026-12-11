# Absensi 1486 Scanner — Android prototype

Proyek Android native awal untuk membungkus tampilan scanner Absensi 1486 dalam WebView. APK debug dibangun melalui GitHub Actions sehingga pengelola dapat mengunduhnya dari HP Android tanpa Android Studio.

## Status saat ini

- Kerangka aplikasi Android/Kotlin tersedia.
- Izin kamera dan akses kamera WebView disiapkan.
- WebView diarahkan ke deployment preview, bukan URL produksi.
- Dependensi WorkManager sudah disiapkan.
- Workflow GitHub Actions menghasilkan APK debug sebagai artifact.

**Penting:** tahap ini belum merupakan scanner offline-first yang selesai. Worker belum mengirim antrean, dan data scan belum dipindahkan ke database lokal native. Jangan gunakan APK prototype ini untuk absensi operasional.

## Tahap integrasi berikutnya

1. Audit penuh alur QR dari `js/scan-proses.js`, model data siswa, sekolah aktif, dan RPC `scan_absen`.
2. Tentukan kontrak JavaScript bridge yang memindahkan setiap scan ke antrean lokal native secara atomik.
3. Tambahkan penyimpanan antrean lokal yang tahan proses aplikasi ditutup/restart.
4. Tambahkan Worker WorkManager dengan constraint jaringan, retry/backoff, token sesi yang aman, batch, dan idempotensi.
5. Pastikan hanya hasil server definitif yang menandai antrean terkirim.
6. Uji konflik, duplikasi, perubahan akun/sekolah, dan pemulihan setelah restart sebelum APK dipakai.

## Build

Jalankan workflow **Build APK Scanner** dari tab Actions. Hasilnya tersedia sebagai artifact `absensi-1486-scanner-debug`.
