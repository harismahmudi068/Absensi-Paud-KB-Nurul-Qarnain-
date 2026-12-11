# Absensi 1486 Scanner — Android prototype

Proyek Android awal untuk membungkus scanner Absensi 1486 dalam WebView. Build dilakukan melalui GitHub Actions.

## Status dan batasan

- APK saat ini masih prototype WebView yang diarahkan ke deployment preview.
- Fitur antrean scan offline native dan sinkronisasi WorkManager belum selesai.
- Jangan gunakan APK ini untuk absensi operasional sampai antrean native selesai diuji.
- Pemeriksaan versi otomatis dirancang berjalan maksimal sekali per 24 jam. Jika ada rilis baru, aplikasi menampilkan konfirmasi, mengunduh APK, lalu meminta Android membuka pemasang.
- Android tetap meminta persetujuan pengguna untuk memasang pembaruan. Instalasi diam-diam tidak dijanjikan.
- Pembaruan mempertahankan data aplikasi hanya jika package ID dan kunci tanda tangan sama.

## Penandatanganan dan pembaruan

Workflow `Release Android APK` memerlukan empat GitHub Actions Secrets:

- `ANDROID_KEYSTORE_BASE64`: isi file keystore dalam format Base64.
- `ANDROID_STORE_PASSWORD`: password keystore.
- `ANDROID_KEY_ALIAS`: alias kunci.
- `ANDROID_KEY_PASSWORD`: password kunci.

Jangan mengganti atau kehilangan keystore setelah APK rilis pertama dibagikan. Semua versi berikutnya wajib memakai keystore yang sama. Jangan mengirim password atau file keystore melalui commit repository.

Setelah secrets disiapkan, jalankan workflow **Release Android APK** dengan versi, atau buat tag `vX.Y.Z`. Workflow membuat GitHub Release dengan asset bernama `absensi-1486-scanner.apk`.

## Build debug

Workflow **Build APK Scanner** tetap menghasilkan APK debug untuk pengujian. APK debug memiliki application ID berbeda (`id.absensi1486.scanner.debug`) dan bukan jalur pembaruan untuk APK release.

## Tahap integrasi berikutnya

1. Audit alur QR dari `js/scan-proses.js`, data siswa, sekolah aktif, dan RPC `scan_absen`.
2. Tambahkan JavaScript bridge untuk menyimpan setiap scan ke antrean lokal native.
3. Tambahkan database lokal dan WorkManager untuk retry/sinkronisasi.
4. Pastikan idempotensi dan hanya tandai terkirim setelah konfirmasi server.
5. Uji offline, restart, pergantian akun/sekolah, dan duplikasi.
