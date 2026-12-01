// Fungsi server: data Portal Orang Tua (tanpa login).
// GET  /api/portal?k=<kode_qr siswa>&v=<halaman>  : baca data (tidak mengubah apa pun).
// POST /api/portal  {k, status: izin|sakit, catatan}  : orang tua melaporkan izin/sakit HARI INI
//      (cara = 'Dashboard Siswa').
// PATCH /api/portal  {k, nama, pan, tgl, jk, alamat, wa}  : orang tua mengubah profil anak.
//      Kelas, NISN, dan tahun masuk TIDAK PERNAH diubah lewat jalur ini. Nomor WA berlaku per anak
//      (satu nomor boleh dipakai beberapa anak, atau tiap anak memakai nomor berbeda).
// POST /api/portal  {k, aksi:'foto_ubah', foto:<JPEG base64>}  : orang tua mengganti foto anak (bila diizinkan sekolah).
//      Foto disimpan di Storage privat 'foto-siswa' dan dikirim kembali ke halaman kartu lewat server ini.
// Environment Variables: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (lihat api/_lib.js)
//
// Aturan pemisahan sekolah:
//  - Satu-satunya masukan dari pengunjung adalah kode QR (UUID).
//  - sekolah_id DIAMBIL dari baris siswa hasil pencarian kode, tidak pernah dari input.
//  - Setiap query lanjutan memakai siswa_id DAN sekolah_id dari baris itu.
//  - Parameter v (dashboard|siswa|absensi|tabungan|piket|hafalan|rapor|libur) membatasi data yang dimuat per menu.
//  - Halaman rapor HANYA memuat raport berstatus 'terbit' milik siswa itu (siswa_id dan sekolah_id dari baris siswa).
//  - Kode tidak dikenal, siswa nonaktif, atau sekolah nonaktif dijawab 404 yang sama.

const L = require('./_lib');

const RE_KODE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIDAK_ADA = { error: 'Kartu tidak ditemukan' };

// ---- Foto siswa: Supabase Storage (bucket privat 'foto-siswa'), diakses hanya lewat server ini ----
const FOTO_BUCKET = 'foto-siswa';
const RE_FOTO = /^(\d+)\/(\d+)-([a-z0-9]{4,16})\.jpg$/;   // {sekolah_id}/{siswa_id}-{kode}.jpg
const FOTO_MAKS_BYTE = 100 * 1024;
const sbEnv = () => ({ url: String(process.env.SUPABASE_URL || '').replace(/\/+$/, ''), key: String(process.env.SUPABASE_SERVICE_ROLE_KEY || '') });
async function sbStorage(metode, path, opsi = {}) {
  const { url, key } = sbEnv();
  if (!url || !key || !RE_FOTO.test(path)) return null;
  const ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), 9000);
  try {
    return await fetch(`${url}/storage/v1/object/${FOTO_BUCKET}/${path}`,
      { method: metode, headers: Object.assign({ apikey: key, Authorization: `Bearer ${key}` }, opsi.headers || {}), body: opsi.body, signal: ac.signal });
  } catch (e) { return null; } finally { clearTimeout(tm); }
}
// Foto anak sebagai data URL (kosong bila tidak ada / gagal). Jalur harus milik siswa & sekolah itu.
async function fotoAmbil(path, sid, id) {
  if (!path || !path.startsWith(`${sid}/${id}-`)) return '';
  const r = await sbStorage('GET', path);
  if (!r || !r.ok) return '';
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length || buf.length > 160 * 1024 || buf[0] !== 0xff || buf[1] !== 0xd8) return '';
  return 'data:image/jpeg;base64,' + buf.toString('base64');
}
// Baca lebar/tinggi JPEG dari penanda SOF (null bila bukan JPEG yang utuh)
function jpegUkuran(buf) {
  if (buf.length < 12 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return null;
  if (buf[buf.length - 2] !== 0xff || buf[buf.length - 1] !== 0xd9) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}
// Saklar sekolah (pengaturan.izin_foto_ortu). Bila kolom belum ada / gagal dibaca: dianggap diizinkan.
const izinFotoOrtu = (sid) =>
  L.panggil(`/rest/v1/pengaturan?sekolah_id=eq.${sid}&select=izin_foto_ortu&limit=1`, 'GET')
    .then((r) => !(r && r[0] && r[0].izin_foto_ortu === false)).catch(() => true);

// Cari siswa dari kode QR sekaligus status sekolahnya dalam SATU query.
// Mengembalikan baris siswa, atau null bila kode tidak dikenal / siswa nonaktif / sekolah nonaktif.
async function cariAktif(k, kolom) {
  const r = (await L.panggil(`/rest/v1/siswa?kode_qr=eq.${encodeURIComponent(k)}&select=${kolom},sekolah:sekolah(status)&limit=2`, 'GET')) || [];
  if (r.length !== 1 || !r[0].aktif) return null;
  const sek = Array.isArray(r[0].sekolah) ? r[0].sekolah[0] : r[0].sekolah;
  if (!sek || sek.status !== 'aktif') return null;
  return r[0];
}

async function ubahFoto(req, res) {
  if (!/^application\/json/i.test(String(req.headers['content-type'] || '')))
    return res.status(415).json({ error: 'Format permintaan tidak didukung' });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const k = String(b.k || '').trim();
  if (!RE_KODE.test(k)) return res.status(404).json(TIDAK_ADA);

  const mentah = String(b.foto || '').replace(/^data:image\/jpeg;base64,/, '');
  if (!mentah || mentah.length > 140000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(mentah))
    return res.status(400).json({ error: 'Foto tidak valid atau terlalu besar' });
  const buf = Buffer.from(mentah, 'base64');
  if (buf.length > FOTO_MAKS_BYTE) return res.status(400).json({ error: 'Ukuran foto terlalu besar (maksimal 100 KB)' });
  const uk = jpegUkuran(buf);
  if (!uk || uk.w < 200 || uk.w > 700 || uk.h < 260 || uk.h > 900 || Math.abs(uk.w / uk.h - 0.75) > 0.02)
    return res.status(400).json({ error: 'Foto tidak valid. Gunakan fitur potong foto di halaman ini' });

  try {
    const s0 = await cariAktif(k, 'id,sekolah_id,aktif,foto_path');
    if (!s0) return res.status(404).json(TIDAK_ADA);
    const sid = Number(s0.sekolah_id), id = Number(s0.id);
    if (!Number.isInteger(sid) || !Number.isInteger(id)) return res.status(404).json(TIDAK_ADA);
    if (!(await izinFotoOrtu(sid))) return res.status(403).json({ error: 'Sekolah tidak mengizinkan orang tua mengubah foto. Hubungi pihak sekolah.' });

    // Jeda antar perubahan (waktu perubahan terakhir tersimpan di nama berkas)
    const lama = String(s0.foto_path || '');
    const m = RE_FOTO.exec(lama);
    if (m) { const t0 = parseInt(m[3], 36); if (Number.isFinite(t0) && Date.now() - t0 < 30000) return res.status(429).json({ error: 'Tunggu beberapa detik sebelum mengubah foto lagi.' }); }

    const baru = `${sid}/${id}-${Date.now().toString(36)}.jpg`;
    const up = await sbStorage('POST', baru, { headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'false', 'cache-control': 'max-age=31536000' }, body: buf });
    if (!up || !up.ok) { console.error('portal.js foto upload', up && up.status); return res.status(500).json({ error: 'Foto belum bisa disimpan, coba lagi beberapa saat' }); }
    let r;
    try {
      r = await L.panggil(`/rest/v1/siswa?id=eq.${id}&sekolah_id=eq.${sid}`, 'PATCH', { foto_path: baru }, { Prefer: 'return=representation' });
    } catch (e) { r = null; }
    if (!Array.isArray(r) || !r.length) { await sbStorage('DELETE', baru); return res.status(500).json({ error: 'Foto belum bisa disimpan, coba lagi beberapa saat' }); }
    if (lama && lama !== baru && RE_FOTO.test(lama) && lama.startsWith(`${sid}/${id}-`)) sbStorage('DELETE', lama);

    await L.catatLog({ pelaku: null, sekolah_id: sid, aksi: 'ubah_foto_dashboard_siswa', rincian: `siswa ${id} ganti foto` });
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('portal.js foto', e.message);
    return res.status(500).json({ error: 'Terjadi kendala, coba lagi beberapa saat' });
  }
}

// Ambil semua baris (per 1000) dengan urutan yang stabil
async function semua(path) {
  const hasil = [];
  for (let i = 0; i < 30; i++) {
    const r = (await L.panggil(`${path}&limit=1000&offset=${i * 1000}`, 'GET')) || [];
    hasil.push(...r);
    if (r.length < 1000) break;
  }
  return hasil;
}

// Saldo + transaksi HARI INI untuk dashboard, tanpa menarik seluruh riwayat tabungan.
// Memakai fungsi database portal_saldo (langkah-portal-saldo.sql); bila belum ada / gagal, memakai cara lama.
async function saldoRingkas(sid, id, hariIni) {
  try {
    const r = await L.panggil('/rest/v1/rpc/portal_saldo', 'POST', { p_sekolah: sid, p_siswa: id, p_tanggal: hariIni });
    const o = Array.isArray(r) ? r[0] : r;
    if (o && typeof o === 'object' && Array.isArray(o.hari_ini) && o.saldo != null) {
      return {
        saldo: Number(o.saldo) || 0,
        hari_ini: o.hari_ini.map((t) => ({ tanggal: t.tanggal, jenis: t.jenis === 'setor' ? 'setor' : 'tarik', jumlah: Number(t.jumlah) || 0, saldo: Number(t.saldo) || 0 }))
      };
    }
    console.error('portal_saldo: bentuk hasil tidak dikenal, memakai cara lama');
  } catch (e) { console.error('portal_saldo gagal, memakai cara lama:', e && e.message); }
  const trx = await semua(`/rest/v1/tabungan_transaksi?siswa_id=eq.${id}&sekolah_id=eq.${sid}&select=id,tanggal,jenis,jumlah&order=tanggal.asc,id.asc`);
  let saldo = 0;
  const hari = [];
  trx.forEach((t) => {
    const j = Number(t.jumlah) || 0;
    saldo += t.jenis === 'setor' ? j : -j;
    if (t.tanggal === hariIni) hari.push({ tanggal: t.tanggal, jenis: t.jenis === 'setor' ? 'setor' : 'tarik', jumlah: j, saldo });
  });
  return { saldo, hari_ini: hari.reverse() };
}

// Bentuk ringkas daftar libur untuk dikirim ke halaman: hanya tanggal khusus (nasional / tanggal) +
// hari libur mingguan + tanggal pembatalan. Halaman menyusun ulang daftar lengkapnya (liburUrai di portal.html).
const liburRingkas = (l) => ({ libur: l.khusus, libur_mgg: l.mgg, libur_batal: l.batal });

const CARA = 'Dashboard Siswa';

const NAMA_HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const dowOf = (t) => new Date(t + 'T00:00:00Z').getUTCDay();
const tglPlus = (t, n) => new Date(Date.parse(t + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

// Kunci publik VAPID untuk pengingat piket (push). Kunci privat hanya dipakai api/piket-notif.js
const VAPID_PUB = String(process.env.VAPID_PUBLIC_KEY || '').trim();
const RE_B64URL = /^[A-Za-z0-9_-]{16,200}$/;
// Alamat tujuan push hanya boleh milik layanan push resmi browser (mencegah server dipakai menembak alamat lain)
function endpointAman(u) {
  try {
    const x = new URL(String(u));
    if (x.protocol !== 'https:' || x.username || x.password || x.port) return false;
    const h = x.hostname.toLowerCase();
    return (
      h === 'fcm.googleapis.com' ||
      h === 'android.googleapis.com' ||
      h.endsWith('.push.services.mozilla.com') ||
      h === 'updates.push.services.mozilla.com' ||
      h.endsWith('.push.apple.com') ||
      h.endsWith('.notify.windows.com')
    );
  } catch (e) {
    return false;
  }
}

// Kalender sekolah untuk perencanaan laporan Portal, mengikuti aturan WhatsApp.
const PORTAL_HARI_SAKIT = 3;
const PORTAL_BATAS_IZIN = 60;
const PORTAL_MAKS_IZIN = 7; // Maksimal hari sekolah aktif untuk izin
const PORTAL_MAKS_KALENDER_IZIN = 90; // Batas pengaman rentang kalender
const PORTAL_HARI_NAMA = {
  minggu: 0, ahad: 0, sunday: 0, sun: 0,
  senin: 1, monday: 1, mon: 1,
  selasa: 2, tuesday: 2, tue: 2,
  rabu: 3, wednesday: 3, wed: 3,
  kamis: 4, thursday: 4, thu: 4,
  jumat: 5, "jum'at": 5, jumaat: 5, friday: 5, fri: 5,
  sabtu: 6, saturday: 6, sat: 6
};
const portalTambahHari = (t, n) => new Date(Date.parse(t + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const portalTglValid = t => {
  if (typeof t !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(t)) return false;
  const [y, m, d] = t.split('-').map(Number), x = new Date(Date.UTC(y, m - 1, d));
  return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d;
};
function portalBarisNonaktif(r) {
  return ['aktif', 'is_active', 'active', 'berlaku'].some(k => r[k] === false || r[k] === 0 || r[k] === 'false');
}
function portalLiburMingguan(rows) {
  const nilai = [];
  const abaikan = /(^id$|created|updated|dibuat|diubah|keterangan|catatan|nama|deskripsi|alasan|note)/i;
  for (const r of rows || []) {
    if (portalBarisNonaktif(r)) continue;
    for (const [k, v] of Object.entries(r)) {
      if (abaikan.test(k) || v == null || typeof v === 'boolean') continue;
      const t = String(v).trim().toLowerCase();
      if (t in PORTAL_HARI_NAMA) { nilai.push({ hari: PORTAL_HARI_NAMA[t], nama: true }); break; }
      if (/^\d+$/.test(t) && Number(t) <= 7) { nilai.push({ angka: Number(t) }); break; }
    }
  }
  const angka = nilai.filter(x => x.angka !== undefined).map(x => x.angka);
  const iso = angka.includes(7) && !angka.includes(0);
  const hasil = new Set();
  for (const x of nilai) hasil.add(x.nama ? x.hari : (iso ? x.angka % 7 : x.angka));
  return hasil;
}
async function portalAmbilLibur(sid, dari, sampai) {
  let mingguan = new Set([0, 6]);
  const tanggalUmum = new Set(), tanggalKelas = new Map(), batalSemua = new Set(), batalKelas = new Map();
  try {
    const rows = await L.panggil('/rest/v1/libur_mingguan?sekolah_id=eq.' + sid + '&select=*', 'GET');
    if (Array.isArray(rows)) {
      if (!rows.length) mingguan = new Set();
      else {
        const hasil = portalLiburMingguan(rows);
        if (hasil.size) mingguan = hasil;
      }
    }
  } catch (e) { console.error('Portal: libur mingguan tidak terbaca, memakai Sabtu-Minggu:', e.message); }
  try {
    const rows = await L.panggil('/rest/v1/libur_tanggal?sekolah_id=eq.' + sid + '&select=*', 'GET');
    for (const r of rows || []) {
      if (portalBarisNonaktif(r)) continue;
      let awal = String(r.mulai || '').slice(0, 10), akhir = String(r.sampai || r.mulai || '').slice(0, 10);
      if (!portalTglValid(awal)) continue;
      if (!portalTglValid(akhir) || akhir < awal) akhir = awal;
      let d = awal < dari ? dari : awal;
      const tujuan = r.kelas_id == null || r.kelas_id === '' ? tanggalUmum :
        (tanggalKelas.get(String(r.kelas_id)) || tanggalKelas.set(String(r.kelas_id), new Set()).get(String(r.kelas_id)));
      for (let i = 0; i < 400 && d <= akhir && d <= sampai; i++, d = portalTambahHari(d, 1)) tujuan.add(d);
    }
  } catch (e) { console.error('Portal: libur tanggal tidak terbaca:', e.message); }
  try {
    const rows = await L.panggil('/rest/v1/libur_nasional?tanggal=gte.' + dari + '&tanggal=lte.' + sampai + '&select=tanggal', 'GET');
    for (const r of rows || []) { const t = String(r.tanggal || '').slice(0, 10); if (portalTglValid(t)) tanggalUmum.add(t); }
  } catch (e) { console.error('Portal: libur nasional tidak terbaca:', e.message); }
  try {
    const rows = await L.panggil('/rest/v1/libur_batal?sekolah_id=eq.' + sid + '&tanggal=gte.' + dari + '&tanggal=lte.' + sampai + '&select=tanggal,kelas_id', 'GET');
    for (const r of rows || []) {
      const t = String(r.tanggal || '').slice(0, 10);
      if (!portalTglValid(t)) continue;
      if (r.kelas_id == null || Number(r.kelas_id) === 0) batalSemua.add(t);
      else {
        const k = String(r.kelas_id);
        if (!batalKelas.has(k)) batalKelas.set(k, new Set());
        batalKelas.get(k).add(t);
      }
    }
  } catch (e) { console.error('Portal: pembatalan libur tidak terbaca:', e.message); }
  return { mingguan, tanggalUmum, tanggalKelas, batalSemua, batalKelas };
}
function portalHariSekolah(t, libur, kid) {
  if (libur.batalSemua.has(t) || (kid != null && libur.batalKelas.get(String(kid))?.has(t))) return true;
  if (libur.mingguan.has(dowOf(t)) || libur.tanggalUmum.has(t)) return false;
  const khusus = kid == null ? null : libur.tanggalKelas.get(String(kid));
  return !(khusus && khusus.has(t));
}
function portalTanggalSakit(mulai, hariIni, libur, kid) {
  if (!portalTglValid(mulai) || mulai < hariIni) return { error: 'Tanggal mulai sakit tidak boleh lampau.' };
  const batas = [];
  let d = hariIni;
  for (let i = 0; i < 120 && batas.length < PORTAL_HARI_SAKIT; i++, d = portalTambahHari(d, 1)) {
    if (portalHariSekolah(d, libur, kid)) batas.push(d);
  }
  let aktif = mulai;
  for (let i = 0; i < 120 && !portalHariSekolah(aktif, libur, kid); i++) aktif = portalTambahHari(aktif, 1);
  if (!portalHariSekolah(aktif, libur, kid) || !batas.includes(aktif))
    return { error: 'Tanggal mulai sakit harus berada dalam tiga hari sekolah aktif terdekat.' };
  const tanggal = [];
  d = aktif;
  for (let i = 0; i < 120 && tanggal.length < PORTAL_HARI_SAKIT; i++, d = portalTambahHari(d, 1)) {
    if (portalHariSekolah(d, libur, kid)) tanggal.push(d);
  }
  if (tanggal.length !== PORTAL_HARI_SAKIT) return { error: 'Jadwal tiga hari sekolah aktif belum dapat ditentukan.' };
  return { tanggal };
}

// Orang tua melaporkan izin/sakit. Semua tanggal divalidasi ulang di server.
async function kirimLaporan(req, res) {
  if (!/^application\/json/i.test(String(req.headers['content-type'] || '')))
    return res.status(415).json({ error: 'Format permintaan tidak didukung' });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const k = String(b.k || '').trim();
  if (!RE_KODE.test(k)) return res.status(404).json(TIDAK_ADA);
  const status = b.status;
  if (status !== 'izin' && status !== 'sakit') return res.status(400).json({ error: 'Pilih Izin atau Sakit' });
  const catatan = String(b.catatan || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (catatan.length > 200) return res.status(400).json({ error: 'Keterangan maksimal 200 karakter' });

  try {
    const s0 = await cariAktif(k, 'id,sekolah_id,kelas_id,aktif');
    if (!s0) return res.status(404).json(TIDAK_ADA);
    const sid = Number(s0.sekolah_id), id = Number(s0.id);
    const kid = s0.kelas_id == null ? null : Number(s0.kelas_id);
    if (!Number.isInteger(sid) || !Number.isInteger(id)) return res.status(404).json(TIDAK_ADA);

    const hariIni = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
    const mulai = String(b.mulai || hariIni).trim();
    const akhir = String(b.akhir || mulai).trim();
    if (!portalTglValid(mulai) || mulai < hariIni)
      return res.status(400).json({ error: 'Tanggal mulai tidak valid atau sudah lampau.' });

    const batasKalender = portalTambahHari(hariIni, PORTAL_BATAS_IZIN + PORTAL_MAKS_KALENDER_IZIN + 10);
    const libur = await portalAmbilLibur(sid, hariIni, batasKalender);
    let tanggal = [];
    if (status === 'sakit') {
      const rencana = portalTanggalSakit(mulai, hariIni, libur, kid);
      if (rencana.error) return res.status(400).json({ error: rencana.error });
      tanggal = rencana.tanggal;
    } else {
      if (!portalTglValid(akhir) || akhir < mulai)
        return res.status(400).json({ error: 'Tanggal akhir harus sama dengan atau setelah tanggal mulai.' });
      if (mulai > portalTambahHari(hariIni, PORTAL_BATAS_IZIN))
        return res.status(400).json({ error: 'Tanggal mulai izin maksimal 60 hari ke depan.' });
      const jumlah = Math.round((Date.parse(akhir + 'T00:00:00Z') - Date.parse(mulai + 'T00:00:00Z')) / 864e5) + 1;
      if (jumlah > PORTAL_MAKS_KALENDER_IZIN)
        return res.status(400).json({ error: 'Rentang tanggal izin terlalu panjang.' });
      for (let i = 0; i < jumlah; i++) {
        const t = portalTambahHari(mulai, i);
        if (portalHariSekolah(t, libur, kid)) tanggal.push(t);
      }
      if (tanggal.length > PORTAL_MAKS_IZIN)
        return res.status(400).json({ error: 'Lama izin maksimal 7 hari sekolah aktif.' });
    }
    if (!tanggal.length)
      return res.status(409).json({ error: 'Tanggal yang dipilih seluruhnya merupakan hari libur sekolah, sehingga tidak ada absensi yang perlu dicatat.' });

    const isi = { status, cara: CARA, jam_datang: null,
      catatan: status === 'sakit' ? ((catatan ? catatan + ' | ' : '') + 'sakit otomatis 3 hari sekolah').slice(0, 200) : (catatan || null),
      diubah: new Date().toISOString(), diubah_oleh: null };
    const ada = await L.panggil('/rest/v1/absensi?siswa_id=eq.' + id + '&sekolah_id=eq.' + sid + '&tanggal=in.(' + tanggal.join(',') + ')&select=tanggal,status', 'GET');
    const tercatat = new Set((ada || []).map(x => x.tanggal));
    const dilindungi = new Set((ada || []).filter(x => ['hadir', 'terlambat', 'libur'].includes(x.status)).map(x => x.tanggal));
    const bolehUbah = new Set((ada || []).filter(x => ['alpa', 'izin', 'sakit'].includes(x.status)).map(x => x.tanggal));
    const berhasil = [];
    for (const t of tanggal) {
      if (dilindungi.has(t)) continue;
      if (bolehUbah.has(t)) {
        const r = await L.panggil('/rest/v1/absensi?siswa_id=eq.' + id + '&sekolah_id=eq.' + sid + '&tanggal=eq.' + t + '&status=in.(alpa,izin,sakit)', 'PATCH', isi, { Prefer: 'return=representation' });
        if (Array.isArray(r) && r.length) berhasil.push(t);
      } else if (!tercatat.has(t)) {
        const r = await L.panggil('/rest/v1/absensi?on_conflict=siswa_id,tanggal', 'POST',
          { sekolah_id: sid, siswa_id: id, tanggal: t, ...isi },
          { Prefer: 'resolution=ignore-duplicates,return=representation' });
        if (Array.isArray(r) && r.length) berhasil.push(t);
      }
    }
    if (!berhasil.length)
      return res.status(409).json({ error: 'Tidak ada tanggal yang dapat dicatat. Absensi Hadir, Terlambat, dan Libur tetap dilindungi.' });
    await L.catatLog({ pelaku: null, sekolah_id: sid, aksi: 'laporan_dashboard_siswa',
      rincian: status + ' siswa ' + id + ' ' + berhasil.join(',') });
    // Buat antrean pengingat langsung dari tanggal yang benar-benar berhasil dicatat.
    let tanggalTindakLanjut = null;
    let calonTindakLanjut = portalTambahHari(berhasil[berhasil.length - 1], 1);
    for (let i = 0; i < 60; i++, calonTindakLanjut = portalTambahHari(calonTindakLanjut, 1)) {
      if (portalHariSekolah(calonTindakLanjut, libur, kid)) {
        tanggalTindakLanjut = calonTindakLanjut;
        break;
      }
    }
    try {
      await require('./_lib').catatPengingatIzinSakit({
        sekolahId: sid, siswaId: id, status, sumber: 'Dashboard Siswa',
        tanggal: berhasil, laporanDiubah: isi.diubah, tanggalTindakLanjut
      });
    } catch (e) {
      console.error('Gagal mencatat antrean pengingat Portal:', e && e.message);
    }
    // Pemberitahuan WhatsApp memakai data yang sudah berhasil dicatat. Kegagalan kirim
    // tidak membatalkan laporan orang tua yang sudah tersimpan.
    try {
      await L.kirimNotifikasiLaporan({
        sekolahId: sid, siswaIds: [id], status, tanggal: berhasil, catatan, sumber: 'Portal Wali Murid'
      });
    } catch (e) {
      console.error('Notifikasi laporan Portal gagal:', e && e.message);
    }
    return res.status(200).json({ ok: true, status, tanggal_diminta: { mulai, akhir: status === 'izin' ? akhir : null }, tanggal_tercatat: berhasil });
  } catch (e) {
    console.error('portal.js POST laporan:', e.message);
    return res.status(500).json({ error: 'Terjadi kendala, coba lagi beberapa saat' });
  }
}

// ---- Ubah profil oleh orang tua (kecuali kelas, NISN, tahun masuk) ----
const normWA = (n) => {
  let d = String(n || '').replace(/\D/g, '');
  if (d[0] === '0') d = '62' + d.slice(1);
  else if (d[0] === '8') d = '62' + d;
  return d;
};
const bersih = (x) => String(x == null ? '' : x).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
const tglValid = (t) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return false;
  const y = +m[1], mo = +m[2], d = +m[3], x = new Date(Date.UTC(y, mo - 1, d));
  return x.getUTCFullYear() === y && x.getUTCMonth() === mo - 1 && x.getUTCDate() === d;
};

// Jenis notifikasi push yang tersedia di sekolah (piket, absensi, tabungan, hafalan)
function notifTersedia(p) {
  // push_*_diizinkan = sakelar Developer per sekolah (kosong dianggap diizinkan)
  const piket = !!(p.piket_aktif && p.notif_piket_aktif && p.push_piket_diizinkan !== false);
  const absensi = !!(p.notif_absensi_aktif && p.push_absensi_diizinkan !== false);
  const tabungan = !!(p.tabungan_aktif && p.notif_tabungan_aktif && p.push_tabungan_diizinkan !== false);
  const hafalan = !!(p.hafalan_aktif && p.notif_hafalan_aktif && p.push_hafalan_diizinkan !== false);
  return { piket, absensi, tabungan, hafalan, ada: piket || absensi || tabungan || hafalan };
}

// Pendaftaran dan pencabutan HP untuk notifikasi push. Satu HP boleh terdaftar untuk beberapa anak.
async function aksiPush(req, res) {
  if (!/^application\/json/i.test(String(req.headers['content-type'] || '')))
    return res.status(415).json({ error: 'Format permintaan tidak didukung' });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const k = String(b.k || '').trim();
  if (!RE_KODE.test(k)) return res.status(404).json(TIDAK_ADA);
  try {
    const s0 = await cariAktif(k, 'id,sekolah_id,aktif,nama');
    if (!s0) return res.status(404).json(TIDAK_ADA);
    const sid = Number(s0.sekolah_id), id = Number(s0.id);
    if (!Number.isInteger(sid) || !Number.isInteger(id)) return res.status(404).json(TIDAK_ADA);

    if (b.aksi === 'push_cabut') {
      const ep = String(b.endpoint || '');
      if (!ep || ep.length > 600) return res.status(400).json({ error: 'Data tidak valid' });
      await L.panggil(`/rest/v1/push_langganan?siswa_id=eq.${id}&sekolah_id=eq.${sid}&endpoint=eq.${encodeURIComponent(ep)}`, 'DELETE');
      return res.status(200).json({ ok: true });
    }

    const peng = ((await L.panggil(`/rest/v1/pengaturan?sekolah_id=eq.${sid}&select=piket_aktif,notif_piket_aktif,notif_absensi_aktif,tabungan_aktif,notif_tabungan_aktif,push_piket_diizinkan,push_absensi_diizinkan,push_tabungan_diizinkan,hafalan_aktif,notif_hafalan_aktif,push_hafalan_diizinkan&limit=1`, 'GET')) || [])[0] || {};
    if (!notifTersedia(peng).ada)
      return res.status(409).json({ error: 'Notifikasi belum diaktifkan oleh sekolah' });
    const lg = b.langganan && typeof b.langganan === 'object' ? b.langganan : {};
    const ep = String(lg.endpoint || '');
    const kk = lg.keys && typeof lg.keys === 'object' ? lg.keys : {};
    const p256dh = String(kk.p256dh || ''), auth = String(kk.auth || '');
    if (!ep || ep.length > 600 || !endpointAman(ep) || !RE_B64URL.test(p256dh) || !RE_B64URL.test(auth))
      return res.status(400).json({ error: 'Data pengingat dari browser tidak valid' });
    const agen = String(b.agen || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 120);
    // Pilihan jenis notifikasi per HP (hanya ditimpa bila dikirim oleh halaman)
    const pil = b.terima && typeof b.terima === 'object' ? b.terima : null;
    const baris = { sekolah_id: sid, siswa_id: id, endpoint: ep, p256dh, auth, agen: agen || null, gagal: 0 };
    if (pil) {
      baris.terima_piket = pil.piket !== false;
      baris.terima_absensi = pil.absensi !== false;
      baris.terima_tabungan = pil.tabungan !== false;
      baris.terima_hafalan = pil.hafalan !== false;
    }
    await L.panggil('/rest/v1/push_langganan?on_conflict=siswa_id,endpoint', 'POST', baris,
      { Prefer: 'resolution=merge-duplicates,return=minimal' });

    // Push konfirmasi hanya dikirim setelah orang tua menekan tombol aktivasi.
    // Pendaftaran ulang otomatis dan perubahan kategori tidak mengirim pesan berulang.
    if (b.konfirmasi_aktif === true) {
      const pub = String(process.env.VAPID_PUBLIC_KEY || '').trim();
      const priv = String(process.env.VAPID_PRIVATE_KEY || '').trim();
      const subj = String(process.env.VAPID_SUBJECT || '').trim();
      if (!pub || !priv || !subj) throw new Error('Konfigurasi VAPID belum lengkap');
      const webpush = require('web-push');
      webpush.setVapidDetails(subj, pub, priv);
      const nama = bersih(s0.nama) || 'Ananda';
      const payload = {
        judul: '🔔Notifikasi Berhasil Diaktifkan',
        isi: 'Notifikasi untuk ananda ' + nama + ' telah aktif di HP ini.\\nMulai sekarang, informasi ananda mengenai absensi, piket, tabungan, hafalan, dan informasi sekolah lainnya akan dikirimkan ke HP yang terdaftar ini.',
        url: '/p/' + k,
        tag: 'push-aktif-' + id + '-' + Buffer.from(ep).toString('base64url').slice(-20),
        ikon: 'piket'
      };
      await webpush.sendNotification(
        { endpoint: ep, keys: { p256dh, auth } },
        JSON.stringify(payload),
        { TTL: 3600, urgency: 'high', timeout: 8000 }
      );
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('portal push:', e && e.message);
    return res.status(500).json({ error: 'Gagal memproses pengingat. Coba lagi' });
  }
}

async function ubahProfil(req, res) {
  if (!/^application\/json/i.test(String(req.headers['content-type'] || '')))
    return res.status(415).json({ error: 'Format permintaan tidak didukung' });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const k = String(b.k || '').trim();
  if (!RE_KODE.test(k)) return res.status(404).json(TIDAK_ADA);

  const nama = bersih(b.nama), pan = bersih(b.pan), alamat = bersih(b.alamat), tempat = bersih(b.tempat);
  const tgl = String(b.tgl || '').trim(), jk = String(b.jk || '').trim();
  const waMasuk = String(b.wa == null ? '' : b.wa).trim();
  const wa = waMasuk ? normWA(waMasuk) : '';
  const hariIni = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });

  if (nama.length < 2 || nama.length > 100) return res.status(400).json({ error: 'Nama lengkap wajib diisi (maksimal 100 karakter)' });
  if (!pan || pan.length > 30) return res.status(400).json({ error: 'Nama panggilan wajib diisi (maksimal 30 karakter)' });
  if (alamat.length > 200) return res.status(400).json({ error: 'Alamat maksimal 200 karakter' });
  if (tempat.length > 50) return res.status(400).json({ error: 'Tempat lahir maksimal 50 karakter' });
  if (jk !== '' && jk !== 'L' && jk !== 'P') return res.status(400).json({ error: 'Jenis kelamin tidak valid' });
  if (tgl && (!tglValid(tgl) || tgl < '1990-01-01' || tgl > hariIni)) return res.status(400).json({ error: 'Tanggal lahir tidak valid' });
  if (waMasuk && !/^62\d{8,13}$/.test(wa)) return res.status(400).json({ error: 'Nomor WhatsApp tidak valid. Contoh: 081234567890' });

  try {
    const s = await cariAktif(k, 'id,sekolah_id,aktif,nama,nama_panggilan,tempat_lahir,tgl_lahir,jenis_kelamin,alamat,siswa_wali(wali_id,wali(no_wa))');
    if (!s) return res.status(404).json(TIDAK_ADA);
    const sid = Number(s.sekolah_id), id = Number(s.id);
    if (!Number.isInteger(sid) || !Number.isInteger(id)) return res.status(404).json(TIDAK_ADA);

    const links = s.siswa_wali || [];
    const lama = (links.map((w) => w.wali && w.wali.no_wa).filter(Boolean))[0] || '';
    if (!wa && lama) return res.status(400).json({ error: 'Nomor WhatsApp tidak boleh dikosongkan' });

    const hasilSiswa = { nama, pan, tempat, tgl, jk, alamat, wa };
    const ubah = [];
    if (nama !== s.nama) ubah.push('nama');
    if (pan !== (s.nama_panggilan || '')) ubah.push('panggilan');
    if (tempat !== (s.tempat_lahir || '')) ubah.push('tempat_lahir');
    if (tgl !== (s.tgl_lahir || '')) ubah.push('tgl_lahir');
    if (jk !== (s.jenis_kelamin || '')) ubah.push('jenis_kelamin');
    if (alamat !== (s.alamat || '')) ubah.push('alamat');
    const dataBerubah = ubah.length > 0;
    if (wa !== lama) ubah.push(`wa ${lama || '-'} ke ${wa}`);
    if (!ubah.length) return res.status(200).json({ ok: true, tidak_berubah: true, siswa: hasilSiswa });

    // 1) Data anak. Kelas, NISN, dan tahun masuk sengaja tidak ada di sini.
    if (dataBerubah) {
      const r = await L.panggil(`/rest/v1/siswa?id=eq.${id}&sekolah_id=eq.${sid}`, 'PATCH',
        { nama, nama_panggilan: pan, tempat_lahir: tempat || null, tgl_lahir: tgl || null, jenis_kelamin: jk || null, alamat: alamat || null },
        { Prefer: 'return=representation' });
      if (!Array.isArray(r) || !r.length) return res.status(404).json(TIDAK_ADA);
    }

    // 2) Nomor WA per anak: nomor yang sama boleh dipakai beberapa anak (baris wali dipakai bersama),
    //    nomor berbeda membuat/memakai baris wali lain. Baris wali milik anak lain tidak diubah.
    if (wa !== lama) {
      const w = await L.panggil('/rest/v1/wali?on_conflict=sekolah_id,no_wa', 'POST',
        { sekolah_id: sid, no_wa: wa }, { Prefer: 'resolution=merge-duplicates,return=representation' });
      const wid = Array.isArray(w) && w[0] ? w[0].id : null;
      if (wid == null) throw new Error('wali tidak tersimpan');
      if (!links.some((x) => String(x.wali_id) === String(wid)))
        await L.panggil('/rest/v1/siswa_wali', 'POST', { siswa_id: id, wali_id: wid }, { Prefer: 'return=representation' });
      await L.panggil(`/rest/v1/siswa_wali?siswa_id=eq.${id}&wali_id=neq.${encodeURIComponent(wid)}`, 'DELETE');
    }

    await L.catatLog({ pelaku: null, sekolah_id: sid, aksi: 'ubah_profil_dashboard_siswa', rincian: `siswa ${id} ubah: ${ubah.join(', ')}` });
    return res.status(200).json({ ok: true, siswa: hasilSiswa });
  } catch (e) {
    console.error('portal.js PATCH', e.message);
    return res.status(500).json({ error: 'Terjadi kendala, coba lagi beberapa saat' });
  }
}


// ---- Raport: kolom dasar (format nilai) + kolom format perkembangan ----
const COL_RAPOR_DASAR = 'id,tahun_ajaran,semester,jenis,kelas_nama,nilai,sakit,izin,alpa,catatan,keputusan,kelas_tujuan,wali_nama,wali_nip,kepsek_nama,kepsek_nip';
const COL_RAPOR = COL_RAPOR_DASAR + ',fmt,data,kelompok_id,salinan_hash,diterbitkan_pada,pengelola_nama,pengelola_nip';
const RE_HASH = /^[A-Za-z0-9_-]{8,128}$/;
// Raport terbit milik siswa; bila kolom tambahan belum ada di database, jatuh ke kolom dasar (format nilai tetap jalan).
async function raporTerbit(id, sid) {
  const dasar = `/rest/v1/rapor?siswa_id=eq.${id}&sekolah_id=eq.${sid}&status=eq.terbit&order=tahun_ajaran.desc,semester.desc,jenis.asc`;
  try { return await semua(`${dasar}&select=${COL_RAPOR}`); } catch (e) { return await semua(`${dasar}&select=${COL_RAPOR_DASAR}`); }
}
// Hanya kunci yang dipakai rapor.js (aspek, kd, nomor, set) yang dikirim ke orang tua; riwayat perubahan master (nama pengubah, waktu) tidak ikut.
function bersihMaster(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  const o = {};
  ['aspek', 'kd', 'nomor', 'set'].forEach((k) => { if (m[k] !== undefined) o[k] = m[k]; });
  return o;
}
// Raport perkembangan: sertakan salinan indikator beku (rapor_salinan), nama kelompok, dan label kelompok.
async function petaRapor(rows, sid) {
  rows = rows || [];
  const per = rows.filter((r) => r.fmt === 'perkembangan');
  const sal = {}, kel = {}; let mode = 'kelas';
  if (per.length) {
    const hs = [...new Set(per.map((r) => r.salinan_hash).filter((h) => typeof h === 'string' && RE_HASH.test(h)))];
    const ks = [...new Set(per.map((r) => r.kelompok_id).filter((k) => Number.isInteger(k)))];
    try { if (hs.length) ((await L.panggil(`/rest/v1/rapor_salinan?hash=in.(${hs.map(encodeURIComponent).join(',')})&select=hash,isi`, 'GET')) || []).forEach((x) => { sal[x.hash] = x.isi; }); } catch (e) {}
    try { if (ks.length) ((await L.panggil(`/rest/v1/rapor_kelompok?id=in.(${ks.join(',')})&select=id,nama`, 'GET')) || []).forEach((x) => { kel[x.id] = x.nama; }); } catch (e) {}
    try { const m = await L.panggil(`/rest/v1/pengaturan?sekolah_id=eq.${sid}&select=kelompok_mode&limit=1`, 'GET'); if (m && m[0] && m[0].kelompok_mode === 'usia') mode = 'usia'; } catch (e) {}
  }
  return rows.map((r) => {
    const o = {
      id: r.id, status: 'terbit', tahun_ajaran: r.tahun_ajaran, semester: r.semester, jenis: r.jenis, kelas_nama: r.kelas_nama || '',
      nilai: Array.isArray(r.nilai) ? r.nilai : [], sakit: r.sakit || 0, izin: r.izin || 0, alpa: r.alpa || 0,
      catatan: r.catatan || '', keputusan: r.keputusan || '', kelas_tujuan: r.kelas_tujuan || '',
      wali_nama: r.wali_nama || '', wali_nip: r.wali_nip || '', kepsek_nama: r.kepsek_nama || '', kepsek_nip: r.kepsek_nip || ''
    };
    if (r.fmt === 'perkembangan') {
      const d = r.data && typeof r.data === 'object' ? r.data : {};
      Object.assign(o, {
        fmt: 'perkembangan', status: 'terbit', data: { n: d.n || {}, o: d.o || {}, oc: d.oc || {}, tb: Array.isArray(d.tb) ? d.tb : [], bl: Array.isArray(d.bl) && d.bl.length <= 12 && d.bl.every((k) => typeof k === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(k)) ? d.bl : [] },
        diterbitkan_pada: r.diterbitkan_pada || null, pengelola_nama: r.pengelola_nama || '', pengelola_nip: r.pengelola_nip || '',
        kelompok_nama: kel[r.kelompok_id] || '', kelompok_label: mode === 'kelas' ? 'Kelompok' : 'Kelompok Usia',
        master: bersihMaster(r.salinan_hash && sal[r.salinan_hash])
      });
    }
    return o;
  });
}


/* Data penandatangan raport portal: mengikuti aturan yang dipakai index.html.
   File tanda tangan dibaca server dari bucket privat setelah QR siswa dan sekolah tervalidasi. */
const RE_UUID_TTD = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RE_PATH_TTD = /^[0-9a-f-]{36}\/[0-9]+-[a-f0-9]{8}\.(png|jpg|webp)$/i;
const nipPortal = v => { const n = String(v || '').replace(/\D/g, ''); return n.length === 18 ? n.slice(0,8)+' '+n.slice(8,14)+' '+n.slice(14,15)+' '+n.slice(15) : String(v || '').trim(); };
async function ttdFilePortal(p) {
  const id = String(p && p.id || ''), path = String(p && p.ttd_path || '');
  if (!RE_UUID_TTD.test(id) || !path.startsWith(id + '/') || !RE_PATH_TTD.test(path) || !L.SB || !L.KEY) return '';
  try {
    const url = L.SB.replace(/\/+$/, '') + '/storage/v1/object/ttd-guru/' + path.split('/').map(encodeURIComponent).join('/');
    const r = await fetch(url, { headers: { apikey: L.KEY, Authorization: 'Bearer ' + L.KEY } });
    if (!r.ok) return '';
    const type = String(r.headers.get('content-type') || '').split(';')[0].toLowerCase();
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(type)) return '';
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > 524288) return '';
    return 'data:' + type + ';base64,' + buf.toString('base64');
  } catch (e) { return ''; }
}
async function raporTandaTangan(rows, sid) {
  rows = rows || [];
  if (!rows.length) return rows;
  try {
    const [kelas, keanggotaan] = await Promise.all([
      L.panggil('/rest/v1/kelas?sekolah_id=eq.' + sid + '&select=nama,wali_profil_id', 'GET'),
      L.panggil('/rest/v1/keanggotaan?sekolah_id=eq.' + sid + '&select=profil_id,role,aktif,profil(id,nama,nip,ttd_path,aktif)', 'GET')
    ]);
    const anggota = (keanggotaan || []).map(x => {
      const p = Array.isArray(x.profil) ? x.profil[0] : x.profil;
      return p ? Object.assign({}, p, { role: x.role, anggota_aktif: x.aktif }) : null;
    }).filter(Boolean);
    const byId = new Map(anggota.map(x => [String(x.id), x]));
    const kelasWali = new Map((kelas || []).map(x => [String(x.nama || '').trim(), String(x.wali_profil_id || '')]));
    const pilihRole = (role, kecuali, aktifSaja) => {
      const a = anggota.filter(x => x.role === role && !kecuali.has(String(x.id)));
      return a.find(x => x.anggota_aktif !== false && x.aktif !== false) || (!aktifSaja ? a[0] : null) || null;
    };
    const data = rows.map(r => {
      const waliId = kelasWali.get(String(r.kelas_nama || '').trim()) || '';
      const wali = byId.get(waliId) || null;
      const kepsek = pilihRole('kepala_sekolah', new Set(), false);
      const kecuali = new Set([wali && String(wali.id), kepsek && String(kepsek.id)].filter(Boolean));
      // Sama dengan pkPengelola(): hanya Pengelola aktif dan bukan penandatangan lain.
      const pengelola = r.fmt === 'perkembangan' ? pilihRole('pengelola', kecuali, true) : null;
      return { r, wali, kepsek, pengelola };
    });
    const profilById = new Map();
    data.forEach(x => [x.wali, x.kepsek, x.pengelola].filter(Boolean).forEach(p => profilById.set(String(p.id), p)));
    const gambar = new Map();
    await Promise.all([...profilById.values()].map(async p => gambar.set(String(p.id), await ttdFilePortal(p))));
    return data.map(x => {
      const profil = p => p ? { id: p.id, nama: p.nama || '', nip: nipPortal(p.nip), ttd: gambar.get(String(p.id)) || null } : null;
      const wali = profil(x.wali);
      if (wali) wali.kelas = x.r.kelas_nama || '';
      return Object.assign({}, x.r, {
        penandatangan: { wali: wali || {}, kepsek: profil(x.kepsek) || {}, pengelola: profil(x.pengelola) },
      });
    });
  } catch (e) {
    console.error('portal rapor tanda tangan:', e && e.message);
    return rows;
  }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');

  if (req.method === 'POST') {
    const a = req.body && typeof req.body === 'object' ? req.body.aksi : '';
    if (a === 'push_daftar' || a === 'push_cabut') return aksiPush(req, res);
    if (a === 'foto_ubah') return ubahFoto(req, res);
    return kirimLaporan(req, res);
  }
  if (req.method === 'PATCH') return ubahProfil(req, res);
  if (req.method !== 'GET') return res.status(405).json({ error: 'Metode tidak diizinkan' });

  const k = String((req.query && req.query.k) || '').trim();
  if (!RE_KODE.test(k)) return res.status(404).json(TIDAK_ADA);
  // Manifest aplikasi (agar halaman ini bisa dipasang di Layar Utama, syarat push di iPhone). Tanpa data siswa.
  if (String((req.query && req.query.v) || '') === 'manifest') {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(JSON.stringify({
      id: '/p/' + k,
      name: 'Portal Siswa',
      short_name: 'Portal Siswa',
      description: 'Portal informasi dan layanan siswa',
      lang: 'id',
      start_url: '/p/' + k,
      scope: '/p/',
      display: 'standalone',
      display_override: ['standalone'],
      background_color: '#eaf6ee',
      theme_color: '#14693a',
      icons: [
        { src: '/portal-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/portal-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/portal-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
      ]
    }));
  }
  // Halaman yang diminta: dashboard | siswa | absensi | tabungan | piket | hafalan | rapor | libur
  const HALAMAN = ['dashboard', 'siswa', 'absensi', 'tabungan', 'piket', 'hafalan', 'rapor', 'libur'];
  const v = HALAMAN.includes(String((req.query && req.query.v) || '')) ? String(req.query.v) : 'dashboard';

  try {
    // 1. Cari siswa dari kode QR
    const cari =
      (await L.panggil(
        `/rest/v1/siswa?kode_qr=eq.${encodeURIComponent(k)}` +
          `&select=id,sekolah_id,nama,nama_panggilan,nisn,kelas_id,aktif,kode_scan,tempat_lahir,tgl_lahir,jenis_kelamin,alamat,tahun_masuk,foto_path,siswa_wali(wali(no_wa)),sekolah:sekolah(nama,status)&limit=2`,
        'GET'
      )) || [];
    if (cari.length !== 1) {
      if (cari.length > 1) console.error('portal: kode_qr ganda, ditolak');
      return res.status(404).json(TIDAK_ADA);
    }
    const s = cari[0];
    if (!s.aktif) return res.status(404).json(TIDAK_ADA);

    const sid = Number(s.sekolah_id);
    const id = Number(s.id);
    if (!Number.isInteger(sid) || !Number.isInteger(id)) return res.status(404).json(TIDAK_ADA);
    // Sekolah ikut terbaca bersama siswa (satu query); sekolah nonaktif dijawab 404 sebelum memuat data lain.
    const sek = Array.isArray(s.sekolah) ? s.sekolah[0] : s.sekolah;
    if (!sek || sek.status !== 'aktif') return res.status(404).json(TIDAK_ADA);

    const hariIni = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
    // Hari libur sesuai kelas siswa: mingguan + nasional + libur_tanggal, dikurangi libur_batal.
    const muatLibur = async () => {
      const th = Number(hariIni.slice(0, 4));
      const awal = `${th - 1}-01-01`, akhir = `${th + 1}-12-31`;
      const kid = s.kelas_id ? Number(s.kelas_id) : null;
      const [mg, nas, tg, bt] = await Promise.all([
        L.panggil(`/rest/v1/libur_mingguan?sekolah_id=eq.${sid}&select=hari`, 'GET'),
        semua(`/rest/v1/libur_nasional?tanggal=gte.${awal}&tanggal=lte.${akhir}&select=tanggal,keterangan&order=tanggal.asc`),
        semua(`/rest/v1/libur_tanggal?sekolah_id=eq.${sid}&sampai=gte.${awal}&mulai=lte.${akhir}&select=id,mulai,sampai,kelas_id,keterangan&order=mulai.asc,id.asc`),
        semua(`/rest/v1/libur_batal?sekolah_id=eq.${sid}&tanggal=gte.${awal}&tanggal=lte.${akhir}&select=tanggal,kelas_id`)
      ]);
      const hr = new Set((mg || []).map((x) => Number(x.hari)));
      const khusus = {};
      nas.forEach((n) => { khusus[n.tanggal] = { ket: n.keterangan || 'Libur nasional', jenis: 'nasional' }; });
      tg.filter((x) => x.kelas_id == null || Number(x.kelas_id) === kid).forEach((x) => {
        const a = Date.parse(x.mulai + 'T00:00:00Z'), b = Date.parse(x.sampai + 'T00:00:00Z');
        for (let t = a, n = 0; t <= b && n < 400; t += 864e5, n++) {
          khusus[new Date(t).toISOString().slice(0, 10)] = { ket: x.keterangan || 'Libur', jenis: 'tanggal' };
        }
      });
      // Pembatalan libur (semua kelas atau kelas anak) menghapus libur apa pun di tanggal itu, termasuk libur mingguan.
      const batal = bt.filter((x) => x.kelas_id == null || Number(x.kelas_id) === 0 || Number(x.kelas_id) === kid).map((x) => x.tanggal);
      const bset = new Set(batal);
      bset.forEach((t) => { delete khusus[t]; });
      // Daftar lengkap (dipakai server untuk piket): mingguan + khusus, dikurangi pembatalan.
      const penuh = [];
      for (let t = Date.UTC(th - 1, 0, 1); t <= Date.UTC(th + 1, 11, 31); t += 864e5) {
        const d = new Date(t), tt = d.toISOString().slice(0, 10);
        if (khusus[tt]) penuh.push({ tanggal: tt, ket: khusus[tt].ket, jenis: khusus[tt].jenis });
        else if (hr.has(d.getUTCDay()) && !bset.has(tt)) penuh.push({ tanggal: tt, ket: 'Libur mingguan', jenis: 'mingguan' });
      }
      return {
        penuh,
        khusus: Object.keys(khusus).sort().map((t) => ({ tanggal: t, ket: khusus[t].ket, jenis: khusus[t].jenis })),
        mgg: [...hr].sort((a, b) => a - b),
        batal: [...bset].sort()
      };
    };

    // Filter jadwal piket dan daftar hafalan: kelas anak ATAU seluruh kelas (kelas_id kosong).
    const kidS = s.kelas_id ? Number(s.kelas_id) : null;
    const fKelas = kidS ? `or=(kelas_id.is.null,kelas_id.eq.${kidS})` : 'kelas_id=is.null';
    // Dashboard hanya perlu baris milik anak ini + piket seluruh kelas; halaman Piket memuat satu kelas penuh.
    const fPiket = v === 'piket'
      ? (kidS
        ? `or=(kelas_id.is.null,kelas_id.eq.${kidS},mode_penugasan.eq.siswa_gabungan)`
        : 'or=(kelas_id.is.null,mode_penugasan.eq.siswa_gabungan)')
      : (kidS
        ? `and=(or(kelas_id.is.null,kelas_id.eq.${kidS},mode_penugasan.eq.siswa_gabungan),or(siswa_id.is.null,siswa_id.eq.${id}))`
        : `and=(or(kelas_id.is.null,mode_penugasan.eq.siswa_gabungan),or(siswa_id.is.null,siswa_id.eq.${id}))`);
    const kolPiket = v === 'piket'
      ? 'id,hari,catatan,siswa_id,kelas_id,mode_penugasan,siswa:siswa(nama,nama_panggilan),kelas:kelas(nama),jenis:piket_jenis(id,nama,cakupan,urutan)'
      : 'hari,catatan,siswa_id,kelas_id,mode_penugasan,jenis:piket_jenis(nama,cakupan)';

    // Logo sekolah: hanya untuk halaman kartu (siswa), diambil terpisah agar halaman tetap jalan
    // walau kolom pengaturan.logo belum ada. Hanya data URL gambar yang diterima.
    const logoP = v === 'siswa' || v === 'rapor'
      ? L.panggil(`/rest/v1/pengaturan?sekolah_id=eq.${sid}&select=logo&limit=1`, 'GET')
          .then(r => { const x = r && r[0] && r[0].logo; return (typeof x === 'string' && x.length <= 150000 && /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+\/=]+$/.test(x)) ? x : ''; })
          .catch(() => '')
      : Promise.resolve('');
    const stempelP = v === 'rapor'
      ? L.panggil(`/rest/v1/pengaturan?sekolah_id=eq.${sid}&select=stempel&limit=1`, 'GET')
          .then(r => { const x = r && r[0] && r[0].stempel; return (typeof x === 'string' && x.length <= 150000 && /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+\\/=]+$/.test(x)) ? x : ''; })
          .catch(() => '')
      : Promise.resolve('');
    // Foto anak dan saklar izin: hanya untuk halaman kartu (siswa); gagal tidak mengganggu halaman.
    const fotoP = v === 'siswa' ? fotoAmbil(String(s.foto_path || ''), sid, id).catch(() => '') : Promise.resolve('');
    const izinP = v === 'siswa' ? izinFotoOrtu(sid) : Promise.resolve(true);
    // 2-3. Pengaturan, kelas, dan data halaman diambil BERSAMAAN (satu putaran ke database).
    const [pengRows, kelasRows, trxData, absData, liburData, pkRows, jnData, itemData, setData, raporData] = await Promise.all([
      L.panggil(
        `/rest/v1/pengaturan?sekolah_id=eq.${sid}&select=nama_sekolah,alamat,kota,tahun_ajaran,tabungan_aktif,piket_aktif,hafalan_aktif,notif_piket_aktif,notif_absensi_aktif,notif_tabungan_aktif,notif_hafalan_aktif,push_piket_diizinkan,push_absensi_diizinkan,push_tabungan_diizinkan,push_hafalan_diizinkan&limit=1`,
        'GET'
      ),
      s.kelas_id
        ? L.panggil(`/rest/v1/kelas?id=eq.${Number(s.kelas_id)}&sekolah_id=eq.${sid}&select=nama&limit=1`, 'GET')
        : Promise.resolve([]),
      v === 'dashboard'
        ? saldoRingkas(sid, id, hariIni)
        : v === 'tabungan'
          ? semua(`/rest/v1/tabungan_transaksi?siswa_id=eq.${id}&sekolah_id=eq.${sid}&select=id,tanggal,jenis,jumlah&order=tanggal.asc,id.asc`)
          : null,
      v === 'dashboard'
        ? L.panggil(`/rest/v1/absensi?siswa_id=eq.${id}&sekolah_id=eq.${sid}&tanggal=eq.${hariIni}&select=tanggal,status,jam_datang,catatan&order=id.desc&limit=1`, 'GET')
        : v === 'absensi'
          ? semua(`/rest/v1/absensi?siswa_id=eq.${id}&sekolah_id=eq.${sid}&select=tanggal,status,jam_datang,catatan&order=tanggal.desc,id.desc`)
          : null,
      v === 'dashboard' || v === 'libur' || v === 'piket' ? muatLibur() : null,
      v === 'dashboard' || v === 'piket'
        ? semua(`/rest/v1/piket_jadwal?sekolah_id=eq.${sid}&${fPiket}&select=${kolPiket}&order=id.asc`)
        : null,
      v === 'hafalan' ? L.panggil(`/rest/v1/hafalan_jenis?sekolah_id=eq.${sid}&select=id,nama,cakupan,urutan&order=urutan.asc,id.asc`, 'GET') : null,
      v === 'dashboard' || v === 'hafalan'
        ? semua(`/rest/v1/hafalan_item?sekolah_id=eq.${sid}&${fKelas}&select=${v === 'dashboard' ? 'id' : 'id,jenis_id,judul,target'}&order=urutan.asc,id.asc`)
        : null,
      v === 'dashboard' || v === 'hafalan'
        ? semua(`/rest/v1/hafalan_setoran?siswa_id=eq.${id}&sekolah_id=eq.${sid}&hafalan_id=not.is.null&select=${v === 'dashboard' ? 'hafalan_id,hasil' : 'hafalan_id,hasil,tanggal'}&order=id.asc`)
        : null,
      v === 'rapor'
        ? raporTerbit(id, sid)
        : null
    ]);
    const peng = (pengRows || [])[0] || {};
    const nt = notifTersedia(peng);
    const liburPenuh = (liburData && liburData.penuh) || [];
    const kelas = (kelasRows || [])[0] || {};

    const wa = ((s.siswa_wali || []).map((w) => w.wali && w.wali.no_wa).filter(Boolean))[0] || '';
    const out = {
      v,
      hari_ini: hariIni,
      siswa: {
        nama: s.nama,
        pan: s.nama_panggilan || '',
        nisn: s.nisn || '',
        kelas: kelas.nama || '',
        tempat: s.tempat_lahir || '',
        tgl: s.tgl_lahir || '',
        jk: s.jenis_kelamin || '',
        alamat: s.alamat || '',
        masuk: s.tahun_masuk || '',
        wa,
        kode_qr: k,
        kode_scan: s.kode_scan || '',
        foto: await fotoP
      },
      sekolah: {
        nama: String(peng.nama_sekolah || '').trim() || sek.nama || '',
        alamat: peng.alamat || '',
        kota: peng.kota || '',
        tahun_ajaran: peng.tahun_ajaran || '',
        logo: await logoP,
        stempel: await stempelP,
        izin_foto: await izinP
      },
      // Pengingat push piket: kunci publik hanya dikirim bila sekolah mengaktifkannya
      push: v === 'dashboard' || v === 'piket'
        ? (nt.ada && VAPID_PUB ? { aktif: true, vapid: VAPID_PUB, jenis: { piket: nt.piket, absensi: nt.absensi, tabungan: nt.tabungan, hafalan: nt.hafalan } } : { aktif: false })
        : undefined,
      // Fitur yang aktif di sekolah ini (menentukan menu Piket dan Hafalan di halaman siswa)
      fitur: { piket: !!peng.piket_aktif, hafalan: !!peng.hafalan_aktif, notif_piket: !!peng.notif_piket_aktif && peng.push_piket_diizinkan !== false, push: nt.ada }
    };

    const petaAbs = (a) => ({
      tanggal: a.tanggal,
      status: a.status,
      jam: a.jam_datang || null,
      catatan: a.catatan || ''
    });

    // Tabungan: setor menambah, selain itu mengurangi (sama dengan tabungan_saldo()).
    const muatTabungan = async () => {
      if (!peng.tabungan_aktif) return { aktif: false };
      if (v === 'dashboard') return { aktif: true, saldo: (trxData && trxData.saldo) || 0, hari_ini: (trxData && trxData.hari_ini) || [] };
      const trx = trxData || [];
      let saldo = 0;
      const riwayat = trx.map((t) => {
        const j = Number(t.jumlah) || 0;
        saldo += t.jenis === 'setor' ? j : -j;
        return { tanggal: t.tanggal, jenis: t.jenis === 'setor' ? 'setor' : 'tarik', jumlah: j, saldo };
      });
      return { aktif: true, saldo, riwayat: riwayat.reverse() };
    };

    // Piket: ringkasan dashboard (hari ini + giliran berikutnya milik anak ini)
    const butirPiket = (r) => ({ jenis: (r.jenis && r.jenis.nama) || 'Piket', semua: !r.siswa_id, catatan: r.catatan || '' });
    const muatPiketRingkas = () => {
      if (!peng.piket_aktif) return { aktif: false };
      const rows = pkRows || [];
      const lib = new Set(liburPenuh.map((x) => x.tanggal));
      const pada = (t) => rows.filter((r) => Number(r.hari) === dowOf(t)).map(butirPiket);
      const libur = lib.has(hariIni);
      let berikut = null;
      for (let n = 1; n <= 14 && !berikut; n++) {
        const t = tglPlus(hariIni, n);
        if (lib.has(t)) continue;
        const item = pada(t);
        if (item.length) berikut = { tanggal: t, hari: dowOf(t), item };
      }
      return { aktif: true, libur, hari_ini: libur ? [] : pada(hariIni), berikut, ada: rows.length > 0 };
    };
    // Piket: jadwal satu pekan (Senin sampai Minggu) untuk kelas anak, lengkap dengan hari libur pekan ini
    // dan libur 30 hari ke depan. Nama anak memakai nama lengkap.
    const muatPiketHalaman = () => {
      if (!peng.piket_aktif) return { aktif: false };
      const rows = pkRows || [];
      const lib = new Map(liburPenuh.map((x) => [x.tanggal, x]));
      const senin = tglPlus(hariIni, -((dowOf(hariIni) + 6) % 7));
      const hari = [1, 2, 3, 4, 5, 6, 0].map((d, ix) => {
        const tanggal = tglPlus(senin, ix);
        const lb = lib.get(tanggal) || null;
        const grup = new Map();
        rows.filter((r) => Number(r.hari) === d).forEach((r) => {
          const jn = r.jenis || {};
          const key = jn.id == null ? 'x' : String(jn.id);
          if (!grup.has(key)) grup.set(key, { jenis: jn.nama || 'Piket', urut: Number(jn.urutan) || 0, semua: jn.cakupan === 'semua', anak: [], entri: [] });
          const g = grup.get(key);
          if (r.siswa_id) {
            const sw = r.siswa || {};
            const nm = String(sw.nama || '').trim() || String(sw.nama_panggilan || '').trim() || '-';
            g.anak.push({ nama: nm, kelas: (r.kelas && r.kelas.nama) || '', saya: Number(r.siswa_id) === id });
            if (r.catatan && !g.entri.some((e) => e.catatan === r.catatan)) g.entri.push({ kelas: null, catatan: r.catatan });
          } else {
            g.entri.push({ kelas: r.kelas_id == null ? null : ((r.kelas && r.kelas.nama) || ''), catatan: r.catatan || '' });
          }
        });
        const item = [...grup.values()].sort((a, b) => a.urut - b.urut || a.jenis.localeCompare(b.jenis, 'id')).map((g) => {
          g.anak.sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
          return g;
        });
        return { hari: d, nama: NAMA_HARI[d], tanggal, hari_ini: tanggal === hariIni, libur: lb ? { ket: lb.ket, jenis: lb.jenis } : null, item };
      });
      const batas = tglPlus(hariIni, 30);
      const libur_depan = liburPenuh
        .filter((x) => x.jenis !== 'mingguan' && x.tanggal > hariIni && x.tanggal <= batas)
        .slice(0, 8)
        .map((x) => ({ tanggal: x.tanggal, ket: x.ket }));
      return { aktif: true, hari, libur_depan };
    };
    // Hafalan: hafalan wajib semua kelas + hafalan kelas anak, lengkap dengan status tiap hafalan
    const muatHafalanData = (rinci) => {
      if (!peng.hafalan_aktif) return { aktif: false };
      const items = itemData || [];
      const st = new Map((setData || []).map((x) => [Number(x.hafalan_id), x]));
      let lancar = 0, ulang = 0;
      items.forEach((i) => { const x = st.get(Number(i.id)); if (x) { if (x.hasil === 'lancar') lancar++; else ulang++; } });
      const hasil = { aktif: true, lancar, ulang, total: items.length };
      if (!rinci) return hasil;
      hasil.jenis = (jnData || []).map((j) => ({
        nama: j.nama,
        cakupan: j.cakupan,
        item: items.filter((i) => Number(i.jenis_id) === Number(j.id)).map((i) => {
          const x = st.get(Number(i.id));
          return { judul: i.judul, target: i.target || '', status: x ? x.hasil : 'belum', tanggal: x ? x.tanggal : null };
        })
      })).filter((g) => g.item.length);
      return hasil;
    };

    // 4. Data per halaman: hanya yang diminta menu yang dimuat
    if (v === 'dashboard') {
      const abs = absData || [];
      out.absen_hari_ini = abs[0] ? petaAbs(abs[0]) : null;
      const tb = await muatTabungan();
      Object.assign(out, liburRingkas(liburData));
      out.tabungan = tb;
      out.piket = muatPiketRingkas();
      out.hafalan = muatHafalanData(false);
    } else if (v === 'absensi') {
      out.absensi = (absData || []).map(petaAbs);
    } else if (v === 'tabungan') {
      out.tabungan = await muatTabungan();
    } else if (v === 'piket') {
      out.piket = muatPiketHalaman();
    } else if (v === 'hafalan') {
      out.hafalan = muatHafalanData(true);
    } else if (v === 'rapor') {
      out.rapor = await raporTandaTangan(await petaRapor(raporData, sid), sid);
    } else if (v === 'libur') {
      Object.assign(out, liburRingkas(liburData));
    }
    return res.status(200).json(out);
  } catch (e) {
    console.error('portal.js', e.message);
    return res.status(500).json({ error: 'Terjadi kendala, coba lagi beberapa saat' });
  }
};
