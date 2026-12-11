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

/* ---------- antrean scan: dikirim di latar saat aplikasi tidak sedang tampil ----------
   Hanya memakai SALINAN antrean (IndexedDB). Antrean asli tetap di aplikasi. */
function idbScan(mode, kerja) {
  return new Promise((ok, gagal) => {
    const o = indexedDB.open('scan_latar', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('kv');
    o.onerror = () => gagal(o.error);
    o.onsuccess = () => {
      const d = o.result, t = d.transaction('kv', mode), r = kerja(t.objectStore('kv'));
      t.oncomplete = () => { d.close(); ok(r.result); };
      t.onerror = t.onabort = () => { d.close(); gagal(t.error); };
    };
  });
}

async function kirimScan() {
  const jendela = await self.clients.matchAll({ type: 'window' });
  // aplikasi sedang tampil: biarkan aplikasi yang mengirim, coba lagi nanti
  if (jendela.some((c) => c.visibilityState === 'visible')) throw new Error('aplikasi aktif');
  const d = await idbScan('readonly', (s) => s.get('data'));
  if (!d || !d.rows.length || Date.now() > d.exp - 10000) return; // sesi habis: tunggu aplikasi dibuka
  for (let i = 0; i < d.rows.length; i += 50) {
    const bagian = d.rows.slice(i, i + 50);
    const r = await fetch(d.url + '/rest/v1/rpc/scan_absen', {
      method: 'POST',
      headers: { apikey: d.key, Authorization: 'Bearer ' + d.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_baris: bagian.map((b) => b.row) })
    });
    if (r.status === 401 || r.status === 403) return;
    if (!r.ok) throw new Error('server ' + r.status);
    const hasil = await r.json();
    const beres = [];
    bagian.forEach((b, n) => {
      const h = hasil[n];
      if (h && (h.hasil === 'dicatat' || (h.hasil === 'sudah_tercatat' && Date.parse(h.jam_datang) === Date.parse(b.row.jam_datang)))) {
        beres.push([b.sek, b.row.siswa_id, b.row.tanggal, b.row.jam_datang].join('|'));
      }
    });
    const lama = (await idbScan('readonly', (s) => s.get('terkirim'))) || [];
    await idbScan('readwrite', (s) => s.put(lama.concat(beres), 'terkirim'));
  }
}

self.addEventListener('sync', (e) => {
  if (e.tag === 'kirim-scan') e.waitUntil(kirimScan());
});
