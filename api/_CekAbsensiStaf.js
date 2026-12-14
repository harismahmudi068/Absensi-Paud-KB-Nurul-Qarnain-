// Cek absensi via WhatsApp untuk staf sekolah. HANYA MEMBACA data, tidak mengubah absensi.
// Awalan _ membuat Vercel tidak menghitungnya sebagai serverless function.
const { cocokkanSiswa } = require('./_AIGuru');

const LABEL = { hadir: 'Hadir', terlambat: 'Terlambat', izin: 'Izin', sakit: 'Sakit', alpa: 'Alpa', libur: 'Libur', belum: 'Belum ada catatan' };
const IKON = { hadir: '✅', terlambat: '⏳', izin: '✉️', sakit: '🤒', alpa: '❌', libur: '🏖️', belum: '❔' };
const URUTAN = ['hadir', 'terlambat', 'sakit', 'izin', 'alpa', 'belum'];
const MAKS_HARI = 31;
const MAKS_NAMA = 80;

function isoValid(x) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(x || ''))) return false;
  const d = new Date(x + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === x;
}
function tambah(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function normKelas(x) {
  return String(x || '').toLowerCase().replace(/\bkelas\b/g, '').replace(/[^a-z0-9]/g, '');
}
function jam(x) {
  const s = String(x || '');
  if (/^\d{2}:\d{2}/.test(s)) return s.slice(0, 5);
  const d = new Date(s);
  return s && !Number.isNaN(d.getTime())
    ? d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' })
    : '';
}

async function ambilAbsensi(sb, sid, dari, sampai, idSiswa) {
  const semua = [];
  const filterSiswa = idSiswa ? '&siswa_id=eq.' + Number(idSiswa) : '';
  for (let offset = 0; offset < 20000; offset += 1000) {
    const rows = await sb('absensi?sekolah_id=eq.' + sid + '&tanggal=gte.' + dari + '&tanggal=lte.' + sampai + filterSiswa +
      '&select=siswa_id,tanggal,status,jam_datang&order=tanggal.asc,siswa_id.asc&limit=1000&offset=' + offset);
    semua.push(...(rows || []));
    if (!rows || rows.length < 1000) break;
  }
  return semua;
}

function daftarBaris(list) {
  const tampil = list.slice(0, MAKS_NAMA).map(x => '• ' + x);
  if (list.length > MAKS_NAMA) tampil.push('…dan ' + (list.length - MAKS_NAMA) + ' lainnya (lihat di aplikasi).');
  return tampil;
}

async function prosesCek(d) {
  const { hasil, pesan, dari, target, siswa, sb, sid, tanggal, formatTanggal, ambilLibur, hariSekolah, catatPesan, kirimBalasanGuru } = d;
  const jawab = async (teks, catatan, perluDicek = false) => {
    await catatPesan(dari, pesan, String(catatan).slice(0, 300), perluDicek);
    await kirimBalasanGuru(target, teks);
  };

  const hariIni = tanggal();
  const awal = hasil.cek_dari || hariIni;
  const akhir = hasil.cek_sampai || awal;
  if (!isoValid(awal) || !isoValid(akhir) || akhir < awal) {
    return jawab('Tanggal yang ingin dicek belum jelas. Contoh: *"cek absen kemarin"* atau *"rekap Ahmad minggu ini"*.', 'Cek absensi: tanggal tidak jelas', true);
  }
  if (akhir > tambah(awal, MAKS_HARI - 1)) {
    return jawab('Sekali cek maksimal ' + MAKS_HARI + ' hari. Silakan persempit tanggalnya, atau buka Riwayat di aplikasi.', 'Cek absensi: rentang terlalu panjang');
  }

  const kelas = (await sb('kelas?sekolah_id=eq.' + sid + '&select=id,nama')) || [];
  const namaKelas = id => (kelas.find(k => String(k.id) === String(id)) || {}).nama || '-';
  const filter = URUTAN.includes(hasil.cek_status) ? hasil.cek_status : 'semua';
  const periode = awal === akhir ? formatTanggal(awal) : formatTanggal(awal) + ' s.d. ' + formatTanggal(akhir);
  const libur = await ambilLibur(awal, akhir);
  const hariList = [];
  for (let t = awal; t <= akhir; t = tambah(t, 1)) hariList.push(t);

  // ===== Satu siswa =====
  if (hasil.cek_lingkup === 'siswa' || hasil.student_name) {
    const cocok = cocokkanSiswa(hasil.student_name, siswa);
    if (cocok.status !== 'cocok') {
      const kandidat = (cocok.kandidat || []).map(x => '• ' + x.nama + ' (' + namaKelas(x.kelas_id) + ')');
      return jawab((cocok.status === 'ambigu'
        ? 'Ada beberapa siswa dengan nama mirip. Mohon tanyakan lagi dengan nama lengkap.'
        : 'Nama *' + (hasil.student_name || '-') + '* belum cocok dengan data siswa aktif. Mohon periksa ejaannya.') +
        (kandidat.length ? '\n\n' + kandidat.join('\n') : ''), 'Cek absensi: nama siswa belum cocok', true);
    }
    const s = cocok.siswa;
    const data = await ambilAbsensi(sb, sid, awal, akhir, s.id);
    const hitung = {};
    const baris = [];
    for (const t of hariList) {
      const a = data.find(x => x.tanggal === t);
      if (!a && (!hariSekolah(t, libur, s.kelas_id) || t > hariIni)) continue;
      const st = a ? a.status : 'belum';
      hitung[st] = (hitung[st] || 0) + 1;
      const j = a ? jam(a.jam_datang) : '';
      baris.push((IKON[st] || '•') + ' ' + formatTanggal(t) + ': *' + (LABEL[st] || st) + '*' + (j ? ' (datang ' + j + ')' : ''));
    }
    const teks = ['📋 *Cek Absensi*', '👤 *' + s.nama + '*', '🏫 ' + namaKelas(s.kelas_id), '📅 ' + periode, ''];
    if (!baris.length) teks.push('Tidak ada hari sekolah atau catatan pada tanggal tersebut.');
    else {
      teks.push(...baris);
      if (hariList.length > 1) teks.push('', 'Jumlah: ' + Object.keys(hitung).map(k => (LABEL[k] || k) + ' ' + hitung[k]).join(', '));
    }
    return jawab(teks.join('\n'), 'Cek absensi siswa: ' + s.nama + ' [' + awal + ' - ' + akhir + ']');
  }

  // ===== Satu kelas / seluruh sekolah =====
  let daftar = siswa;
  let judul = 'Seluruh sekolah';
  if (hasil.cek_lingkup === 'kelas' || hasil.nama_kelas) {
    const q = normKelas(hasil.nama_kelas);
    let pilih = q ? kelas.filter(k => normKelas(k.nama) === q) : [];
    if (!pilih.length && q) pilih = kelas.filter(k => normKelas(k.nama).includes(q));
    if (pilih.length !== 1) {
      return jawab('Kelas mana yang ingin dicek? Daftar kelas:\n' + kelas.map(k => '• ' + k.nama).join('\n'), 'Cek absensi: kelas belum jelas', true);
    }
    daftar = siswa.filter(s => String(s.kelas_id) === String(pilih[0].id));
    judul = pilih[0].nama;
  }
  if (!daftar.length) return jawab('Belum ada siswa aktif pada ' + judul + '.', 'Cek absensi: tidak ada siswa');

  const data = await ambilAbsensi(sb, sid, awal, akhir);
  const peta = new Map(data.map(a => [a.siswa_id + '|' + a.tanggal, a]));
  const kelompok = Object.fromEntries(URUTAN.map(k => [k, new Map()]));
  for (const s of daftar) {
    for (const t of hariList) {
      const a = peta.get(s.id + '|' + t);
      if (a && a.status === 'libur') continue;
      if (!a && (!hariSekolah(t, libur, s.kelas_id) || t > hariIni)) continue;
      const st = a ? a.status : 'belum';
      if (kelompok[st]) kelompok[st].set(s, (kelompok[st].get(s) || 0) + 1);
    }
  }
  const total = k => [...kelompok[k].values()].reduce((x, y) => x + y, 0);
  const teks = ['📋 *Cek Absensi: ' + judul + '*', '📅 ' + periode, '👥 Siswa aktif: ' + daftar.length, ''];
  if (!URUTAN.some(total)) {
    teks.push('Tidak ada hari sekolah atau catatan pada tanggal tersebut.');
  } else {
    const satuan = hariList.length > 1 ? ' catatan' : ' siswa';
    const tampil = filter === 'semua' ? URUTAN : [filter];
    for (const k of tampil) teks.push(IKON[k] + ' ' + LABEL[k] + ': *' + total(k) + '*' + satuan);
    // Nama yang hadir hanya ditampilkan bila diminta, agar pesan tidak terlalu panjang.
    for (const k of tampil) {
      if ((k === 'hadir' && filter !== 'hadir') || !kelompok[k].size) continue;
      const nama = [...kelompok[k]]
        .sort((a, b) => b[1] - a[1] || String(a[0].nama).localeCompare(String(b[0].nama)))
        .map(([s, n]) => s.nama + (judul === 'Seluruh sekolah' ? ' (' + namaKelas(s.kelas_id) + ')' : '') + (hariList.length > 1 ? ' – ' + n + ' hari' : ''));
      teks.push('', '*' + LABEL[k] + ':*', ...daftarBaris(nama));
    }
  }
  return jawab(teks.join('\n'), 'Cek absensi ' + judul + ' [' + awal + ' - ' + akhir + ']');
}

module.exports = { prosesCek };
