/* Service worker bersama: meneruskan permintaan jaringan tanpa cache, serta menangani notifikasi push.
   Fetch diteruskan langsung ke jaringan; tidak mengubah isi respons atau strategi cache.
   - badge : siluet putih transparan di bilah status HP (/ikon-badge.png)
   - icon  : gambar sesuai jenis notifikasi (/notif-<jenis>.png), hanya nama yang dikenal yang dipakai */
const IKON_DIKENAL = ['piket', 'hadir', 'terlambat', 'alpa', 'sakit', 'izin', 'libur', 'tabungan-masuk', 'tabungan-keluar'];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// Sinyal kontrol jaringan agar Chrome mengenali Service Worker untuk instalasi PWA.
// Tidak memanggil respondWith(): seluruh permintaan tetap berjalan normal melalui jaringan.
self.addEventListener('fetch', (e) => {
  e.respondWith(fetch(e.request));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { judul: 'Pemberitahuan', isi: e.data ? e.data.text() : '' }; }
  const judul = String(d.judul || 'Pemberitahuan').slice(0, 80);
  const ikon = IKON_DIKENAL.indexOf(String(d.ikon || '')) >= 0 ? String(d.ikon) : 'piket';
  const tag = String(d.tag || 'piket');
  e.waitUntil(self.registration.showNotification(judul, {
    body: String(d.isi || '').slice(0, 500),
    icon: '/notif-' + ikon + '.png',
    badge: '/ikon-badge.png',
    tag: tag,
    renotify: true, // notifikasi dengan tag sama menggantikan yang lama dan tetap berbunyi
    data: { url: String(d.url || '/') }
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  let tujuan;
  try { tujuan = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin); }
  catch (_) { tujuan = new URL('/', self.location.origin); } // alamat rusak: buka beranda
  // hanya alamat di situs ini yang boleh dibuka
  if (tujuan.origin !== self.location.origin) return;
  e.waitUntil((async () => {
    const semua = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of semua) {
      try {
        if (new URL(c.url).pathname === tujuan.pathname) {
          await c.focus();
          if ('navigate' in c) await c.navigate(tujuan.href);
          return;
        }
      } catch (_) { /* lanjut */ }
    }
    await self.clients.openWindow(tujuan.href);
  })());
});

// Browser kadang mengganti alamat langganan push. Langganan baru dibuat ulang di sini;
// server mengetahuinya saat orang tua membuka Halaman Siswa berikutnya (halaman mendaftarkan ulang otomatis).
self.addEventListener('pushsubscriptionchange', (e) => {
  e.waitUntil((async () => {
    try {
      const lama = e.oldSubscription;
      if (!e.newSubscription && lama && lama.options && lama.options.applicationServerKey) {
        await self.registration.pushManager.subscribe(lama.options);
      }
    } catch (_) { /* didaftarkan ulang saat halaman dibuka */ }
  })());
});

/* ---------- antrean scan: dikirim di latar ----------
   Memakai SALINAN antrean (IndexedDB). Antrean asli tetap di aplikasi. Jawaban server dicatat di 'hasil'. */
function idbScan(mode, kerja) {
  return new Promise((ok, gagal) => {
    const o = indexedDB.open('scan_latar', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('kv');
    o.onerror = () => gagal(o.error);
    o.onsuccess = () => {
      const d = o.result, t = d.transaction('kv', mode), r = kerja(t.objectStore('kv'));
      t.oncomplete = () => { d.close(); ok(r && r.result); };
      t.onerror = t.onabort = () => { d.close(); gagal(t.error); };
    };
  });
}
const PASTI = ['dicatat', 'sudah_tercatat', 'nonaktif', 'tidak_ditemukan'];
const kunciScan = (sek, r) => [sek, r.siswa_id, r.tanggal, r.jam_datang].join('|');
async function catatScan(status, detail) {
  try {
    await idbScan('readwrite', (s) => s.put({
      status: String(status || '').slice(0, 50),
      detail: String(detail || '').slice(0, 180),
      at: Date.now()
    }, 'diag'));
  } catch (_) { /* diagnostik tidak boleh mengganggu pengiriman antrean */ }
}
async function kirimScan() {
  await catatScan('event_diterima', 'Service Worker menerima Background Sync');
  if (!self.navigator.locks) {
    await catatScan('web_locks_tidak_tersedia', 'Browser tidak menyediakan Web Locks API');
    throw new Error('Web Locks tidak tersedia untuk sinkronisasi scan');
  }
  await self.navigator.locks.request('kirim-scan', async () => {
    /* Snapshot dibaca setelah lock diperoleh agar tidak memakai antrean lama. */
    const d = await idbScan('readonly', (s) => s.get('data'));
    if (!d) { await catatScan('snapshot_tidak_ada', 'Salinan antrean tidak ditemukan di IndexedDB'); return; }
    if (!Array.isArray(d.rows) || !d.rows.length) { await catatScan('antrean_kosong', 'Snapshot ada tetapi tidak berisi antrean'); return; }
    await catatScan('snapshot_dibaca', d.rows.length + ' baris antrean ditemukan');
    if (!d.exp || Date.now() > d.exp - 10000) {
      await catatScan('token_kedaluwarsa', 'Token pada snapshot sudah kedaluwarsa atau hampir kedaluwarsa');
      throw new Error('Sesi Supabase kedaluwarsa; menunggu pembaruan sesi dari aplikasi');
    }

    let hasilLokalAwal = 0;
    let hasilServerBaru = 0;
    const awal = (await idbScan('readonly', (s) => s.get('hasil'))) || {};
    let hasilDariAplikasi = 0;
    let hasilDariBackgroundSync = 0;
    let hasilAsalTidakDiketahui = 0;
    d.rows.forEach((b) => {
      const x = awal[kunciScan(b.sek, b.row)];
      if (x) {
        hasilLokalAwal++;
        if (x._asal_sinkronisasi === 'aplikasi') hasilDariAplikasi++;
        else if (x._asal_sinkronisasi === 'background_sync') hasilDariBackgroundSync++;
        else hasilAsalTidakDiketahui++;
      }
    });

    for (;;) {
      const h = (await idbScan('readonly', (s) => s.get('hasil'))) || {};
      const bagian = d.rows.filter((b) => !h[kunciScan(b.sek, b.row)]).slice(0, 50);
      if (!bagian.length) {
        let status = 'selesai_dari_server';
        if (hasilServerBaru === 0) status = 'selesai_dari_cache_lokal';
        else if (hasilLokalAwal > 0) status = 'selesai_campuran_cache_dan_server';
        await catatScan(status,
          'Total baris=' + d.rows.length +
          '; hasil tersimpan dari jalur aplikasi=' + hasilDariAplikasi +
          '; hasil tersimpan dari Background Sync sebelumnya=' + hasilDariBackgroundSync +
          '; hasil lama tanpa penanda asal=' + hasilAsalTidakDiketahui +
          '; total hasil lokal sebelum proses=' + hasilLokalAwal +
          '; hasil definitif baru dari respons server pada proses ini=' + hasilServerBaru + '.');
        return;
      }
      await catatScan('mengirim', 'Mengirim ' + bagian.length + ' baris ke Supabase');
      let r;
      try {
        r = await fetch(d.url + '/rest/v1/rpc/scan_absen', {
          method: 'POST',
          signal: AbortSignal.timeout(15000),
          headers: { apikey: d.key, Authorization: 'Bearer ' + d.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ p_baris: bagian.map((b) => b.row) })
        });
      } catch (err) {
        await catatScan('jaringan_gagal', err && err.name ? err.name : 'Fetch gagal');
        throw err;
      }
      if (r.status === 401 || r.status === 403) {
        await catatScan('sesi_ditolak', 'Supabase mengembalikan HTTP ' + r.status);
        throw new Error('Sesi Supabase ditolak (' + r.status + '); menunggu pembaruan sesi');
      }
      if (!r.ok) {
        await catatScan('server_gagal', 'Supabase mengembalikan HTTP ' + r.status);
        throw new Error('server ' + r.status);
      }
      let res;
      try { res = await r.json(); } catch (_) {
        await catatScan('respons_tidak_valid', 'Respons server bukan JSON yang valid');
        throw new Error('Respons scan bukan JSON yang valid');
      }
      if (!Array.isArray(res)) {
        await catatScan('respons_tidak_valid', 'Respons scan tidak berbentuk array');
        throw new Error('Respons scan tidak berbentuk array');
      }
      let n = 0;
      bagian.forEach((b, i) => {
        if (res[i] && PASTI.includes(res[i].hasil)) { h[kunciScan(b.sek, b.row)] = Object.assign({}, res[i], { _asal_sinkronisasi: 'background_sync', _asal_waktu: Date.now() }); n++; }
      });
      if (n) {
        await idbScan('readwrite', (s) => s.put(h, 'hasil'));
        hasilServerBaru += n;
        await catatScan('hasil_server_diterima', 'Respons Supabase memberikan ' + n + ' hasil definitif dari ' + bagian.length + ' baris yang dikirim.');
      }
      if (n !== bagian.length) {
        await catatScan('hasil_belum_lengkap', n + ' dari ' + bagian.length + ' hasil definitif');
        throw new Error('Sebagian hasil scan belum definitif; Background Sync perlu mencoba lagi');
      }
    }
  });
}

async function catatDiagKoneksiSW(status, detail) {
  try {
    await idbScan('readwrite', (st) => st.put({
      status: String(status || '').slice(0, 60),
      detail: String(detail || '').slice(0, 180),
      at: Date.now()
    }, 'diag_koneksi_sw'));
  } catch (_) { /* diagnosis tidak boleh mengganggu worker */ }
}
self.addEventListener('sync', (e) => {
  if (e.tag === 'diagnostik-koneksi') e.waitUntil((async () => {
    await catatDiagKoneksiSW('sync_diterima', 'Chrome menjalankan Background Sync setelah tag diagnostik didaftarkan.');
    try {
      const r = await fetch(self.location.origin + '/favicon.ico?diag-sw=' + Date.now(), { cache: 'no-store' });
      await catatDiagKoneksiSW(r.ok ? 'fetch_worker_berhasil' : 'fetch_worker_http_gagal', 'Fetch dari Service Worker menghasilkan HTTP ' + r.status + '.');
      if (!r.ok) throw new Error('HTTP ' + r.status);
    } catch (err) {
      await catatDiagKoneksiSW('fetch_worker_gagal', err && err.message ? err.message : 'Fetch gagal');
      throw err;
    }
  })());
});
self.addEventListener('sync', (e) => {
  if (e.tag === 'kirim-scan') e.waitUntil((async () => {
    try { await kirimScan(); }
    catch (err) {
      await catatScan('gagal', err && err.message ? err.message : 'Kesalahan tidak diketahui');
      throw err; // biarkan browser menjadwalkan percobaan ulang
    }
  })());
});