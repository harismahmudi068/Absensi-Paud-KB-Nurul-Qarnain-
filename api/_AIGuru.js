// Modul pendukung AI Guru. Bukan endpoint/serverless function baru.
// AI hanya mengubah pesan bebas menjadi JSON; validasi dan penyimpanan tetap dilakukan Webhook.
const { GoogleGenAI, Type } = require('@google/genai');
const { generateContentDenganPengaman, klasifikasiErrorGemini } = require('./_geminiGuard');

const MODEL = 'gemini-3.5-flash-lite';
const SYSTEM_PROMPT = [
  'Anda adalah penerjemah maksud pesan WhatsApp staf PAUD menjadi data absensi terstruktur.',
  'Pahami bahasa apa pun (Indonesia, Jawa, Madura, Inggris, Arab, dan lainnya), singkatan, typo, kalimat tidak baku, dan pesan panjang.',
  'Ada dua jenis tugas: (1) intent absensi = MENCATAT absensi satu siswa: hadir, terlambat, izin, atau sakit. (2) intent cek = BERTANYA atau meminta melihat data absensi/rekap, tanpa mengubah apa pun.',
  'Pertanyaan seperti siapa yang tidak masuk, apakah Ahmad sudah datang, rekap kelas, berapa yang hadir, cek absen, adalah intent cek. Jangan pernah menganggap pertanyaan sebagai perintah mencatat.',
  'Untuk intent cek: cek_lingkup = siswa jika menanyakan satu anak, kelas jika menanyakan satu kelas/kelompok, sekolah jika semua. Isi student_name atau nama_kelas sesuai yang disebut.',
  'Untuk intent cek: cek_status = hadir, terlambat, izin, sakit, alpa, atau belum (belum absen/belum datang). Gunakan semua untuk rekap umum atau pertanyaan siapa yang tidak masuk.',
  'Untuk intent cek: isi cek_dari dan cek_sampai berformat YYYY-MM-DD, dihitung dari tanggal_hari_ini (kemarin, pekan ini mulai Senin, bulan ini mulai tanggal 1, dan seterusnya). Tanpa keterangan waktu gunakan hari ini. Untuk intent cek, status diisi tidak_ada dan waktu boleh hari_ini.',
  'Jangan pernah membuat atau menebak nama siswa atau kelas. Ambil nama yang benar-benar disebut. Jika tidak ada, kosongkan.',
  'Jangan mengarang tanggal. Jika tidak ada tanggal, gunakan hari_ini. Gunakan zona waktu Asia/Jakarta.',
  'Untuk intent absensi: jika status jelas: izin, sakit, hadir, atau terlambat. Jika status tidak jelas, intent ragu dan status tidak_ada.',
  'Jika pesan bukan perintah absensi dan bukan permintaan cek, intent bukan_absensi.',
  'WAKTU: hari ini=hari_ini; besok=besok; lusa=lusa; nama hari=nama_hari; tanggal eksplisit=tanggal; waktu lampau=lampau.',
  'Kata tadi/baru saja yang merujuk kejadian pada hari pesan dikirim berarti hari_ini, bukan lampau. Untuk hadir/terlambat, frasa tadi pagi/siang/sore/hari ini tetap hari_ini kecuali pesan jelas menyebut kemarin atau tanggal lampau.',
  'Jika pesan menyebut terlambat atau hadir lalu menegaskan bukan alpa/tidak alpa, gunakan status eksplisit terlambat/hadir; jangan mengubahnya menjadi status lain.',
  'Jika pesan menyebut beberapa hari terpisah, buat satu entri per hari. Jika menyebut rentang, gunakan sampai.',
  'Untuk durasi seperti 3 hari atau seminggu, isi jumlah_hari. Jangan mengubah daftar hari menjadi rentang.',
  'Untuk tanggal angka gunakan format Indonesia HARI/BULAN/TAHUN. Jika tahun tidak disebut, kosongkan.',
  'Jika menyebut nama hari dan tanggal sekaligus, isi hari_tertulis persis sebagai nama_hari pada entri tanggal.',
  'Untuk sakit, Webhook akan menerapkan aturan otomatis tiga hari sekolah aktif yang sudah berlaku.',
  'Nama status harus salah satu dari izin, sakit, hadir, terlambat, tidak_ada.',
  'Keluaran WAJIB JSON sesuai schema. Jangan sertakan Markdown atau penjelasan.'
].join('\n');

function rapikanWaktu(list) {
  const valid = [];
  for (const w of (Array.isArray(list) ? list : [])) {
    if (!w || !['hari_ini','besok','lusa','nama_hari','tanggal','lampau'].includes(w.tipe)) continue;
    const x = { tipe:w.tipe, jumlah_hari:Math.max(1,Math.min(30,Number(w.jumlah_hari)||1)) };
    if (w.tipe === 'nama_hari') {
      x.nama_hari = String(w.nama_hari||'').toLowerCase().replace(/[^a-z]/g,'');
      x.pekan_depan = w.pekan_depan === true;
      if (!['senin','selasa','rabu','kamis','jumat','sabtu','minggu','ahad'].includes(x.nama_hari)) continue;
    }
    if (w.tipe === 'tanggal') {
      x.tanggal = Number(w.tanggal);
      if (!Number.isInteger(x.tanggal)||x.tanggal<1||x.tanggal>31) continue;
      const bulan=Number(w.bulan), tahun=Number(w.tahun);
      if (Number.isInteger(bulan)&&bulan>=1&&bulan<=12) x.bulan=bulan;
      if (Number.isInteger(tahun)&&tahun>=2000&&tahun<=2100) x.tahun=tahun;
      if (w.hari_tertulis) x.hari_tertulis=String(w.hari_tertulis).toLowerCase().replace(/[^a-z]/g,'');
    }
    if (w.sampai) {
      if (!['hari_ini','besok','lusa','nama_hari','tanggal'].includes(w.sampai.tipe)) {
        x.sampai_gagal=true;
      } else {
        const z={tipe:w.sampai.tipe};
        if (z.tipe==='nama_hari') {
          z.nama_hari=String(w.sampai.nama_hari||'').toLowerCase().replace(/[^a-z]/g,'');
          z.pekan_depan=w.sampai.pekan_depan===true;
          if (!['senin','selasa','rabu','kamis','jumat','sabtu','minggu','ahad'].includes(z.nama_hari)) x.sampai_gagal=true;
        }
        if (z.tipe==='tanggal') {
          z.tanggal=Number(w.sampai.tanggal);
          if (!Number.isInteger(z.tanggal)||z.tanggal<1||z.tanggal>31) x.sampai_gagal=true;
          const b=Number(w.sampai.bulan),t=Number(w.sampai.tahun);
          if (Number.isInteger(b)&&b>=1&&b<=12) z.bulan=b;
          if (Number.isInteger(t)&&t>=2000&&t<=2100) z.tahun=t;
        }
        if (!x.sampai_gagal) x.sampai=z;
      }
    }
    valid.push(x);
  }
  return valid.length?valid:[{tipe:'hari_ini',jumlah_hari:1}];
}

async function catatTokenPemakaianGuru(callbackCatat,response,status,kode) {
  if(typeof callbackCatat!=='function') return;
  const u=response&&response.usageMetadata?response.usageMetadata:{};
  const angka=v=>Number.isFinite(Number(v))&&v!==null&&v!==undefined?Math.max(0,Math.trunc(Number(v))):null;
  const ada=u.promptTokenCount!=null||u.candidatesTokenCount!=null||u.totalTokenCount!=null;
  try {
    await callbackCatat({
      layanan:'analisis_guru',model:MODEL,input_tokens:angka(u.promptTokenCount),
      output_tokens:angka(u.candidatesTokenCount),total_tokens:angka(u.totalTokenCount),
      status:status==='gagal'?'gagal':(ada?'berhasil':'metadata_tidak_tersedia'),
      kode_error:kode||null
    });
  } catch(e) { console.warn('Pencatatan pemakaian AI Guru dilewati:',e.message||e); }
}

function sesuaikanWaktuDariPesan(pesan,status,waktu) {
  const teks=String(pesan||'').toLowerCase();
  if(!['hadir','terlambat'].includes(status)||!(/\btadi\b|\bbaru saja\b/.test(teks))) return waktu;
  // Jangan menggeser tanggal yang memang disebut eksplisit atau konteks yang jelas menunjuk hari sebelumnya.
  const tanggalEksplisit=/\b(?:tanggal|tgl\.?)\s*\d{1,2}\b|\b\d{1,2}[\/-]\d{1,2}(?:[\/-]\d{2,4})?\b/.test(teks);
  const konteksLampau=/\b(kemarin|kemaren|kelmarin|hari sebelumnya|sehari sebelumnya|minggu lalu|pekan lalu|bulan lalu|tahun lalu)\b/.test(teks);
  if(tanggalEksplisit||konteksLampau) return waktu;
  return [{tipe:'hari_ini',jumlah_hari:1}];
}

async function analisisPesanGuru({pesan,tanggalHariIni,kunciAi,pengamanGemini,catatPemakaian}) {
  const keys=Array.isArray(kunciAi)
    ? kunciAi.filter(x=>x&&x.error_permanen!==true&&String(x.api_key||'').trim())
    : (String(kunciAi||'').trim()?[{id:null,label:'API Key sekolah',api_key:String(kunciAi).trim()}]:[]);
  if(!keys.length) throw new Error('Kunci AI sekolah belum tersedia.');
  const schema={
    type:Type.OBJECT,
    properties:{
      intent:{type:Type.STRING,enum:['absensi','cek','bukan_absensi','ragu']},
      student_name:{type:Type.STRING},
      status:{type:Type.STRING,enum:['izin','sakit','hadir','terlambat','tidak_ada']},
      cek_lingkup:{type:Type.STRING,enum:['siswa','kelas','sekolah']},
      nama_kelas:{type:Type.STRING},
      cek_status:{type:Type.STRING,enum:['semua','hadir','terlambat','izin','sakit','alpa','belum']},
      cek_dari:{type:Type.STRING},
      cek_sampai:{type:Type.STRING},
      waktu:{
        type:Type.ARRAY,
        items:{
          type:Type.OBJECT,
          properties:{
            tipe:{type:Type.STRING,enum:['hari_ini','besok','lusa','nama_hari','tanggal','lampau']},
            nama_hari:{type:Type.STRING},pekan_depan:{type:Type.BOOLEAN},
            tanggal:{type:Type.INTEGER},bulan:{type:Type.INTEGER},tahun:{type:Type.INTEGER},
            hari_tertulis:{type:Type.STRING},jumlah_hari:{type:Type.INTEGER},
            sampai:{
              type:Type.OBJECT,
              properties:{
                tipe:{type:Type.STRING,enum:['hari_ini','besok','lusa','nama_hari','tanggal']},
                nama_hari:{type:Type.STRING},pekan_depan:{type:Type.BOOLEAN},
                tanggal:{type:Type.INTEGER},bulan:{type:Type.INTEGER},tahun:{type:Type.INTEGER}
              },
              required:['tipe']
            }
          },
          required:['tipe','jumlah_hari']
        }
      },
      alasan:{type:Type.STRING},confidence:{type:Type.NUMBER}
    },
    required:['intent','student_name','status','waktu','alasan','confidence'],
    additionalProperties:false
  };
  const namaHariIni=tanggalHariIni
    ? new Date(tanggalHariIni+'T00:00:00Z').toLocaleDateString('id-ID',{weekday:'long',timeZone:'UTC'})
    : '';
  const input={tanggal_hari_ini:String(tanggalHariIni||''),nama_hari_ini:namaHariIni,pesan_asli:String(pesan||'')};
  const attempts=[];
  let lastError=null;
  for(const key of keys) {
    let response=null;
    const label=String(key.label||'Akun Gemini').slice(0,60);
    try {
      const ai=new GoogleGenAI({apiKey:String(key.api_key).trim()});
      response=await generateContentDenganPengaman({
        model:MODEL,apiKeyId:key.id,pengamanGemini,
        generate:()=>ai.models.generateContent({
          model:MODEL,contents:JSON.stringify(input),
          config:{
            systemInstruction:SYSTEM_PROMPT,responseMimeType:'application/json',
            responseSchema:schema,temperature:0,maxOutputTokens:512,
            abortSignal:typeof AbortSignal!=='undefined'&&AbortSignal.timeout?AbortSignal.timeout(25000):undefined
          }
        })
      });
      const raw=JSON.parse(String(response&&response.text||'').trim());
      const intent=['absensi','cek','bukan_absensi','ragu'].includes(raw.intent)?raw.intent:'ragu';
      const status=['izin','sakit','hadir','terlambat'].includes(raw.status)?raw.status:'tidak_ada';
      const confidence=Number(raw.confidence);
      await catatTokenPemakaianGuru(catatPemakaian,response,'berhasil',null);
      return {
        intent,status,student_name:String(raw.student_name||'').trim().slice(0,160),
        cek_lingkup:['siswa','kelas','sekolah'].includes(raw.cek_lingkup)?raw.cek_lingkup:'sekolah',
        nama_kelas:String(raw.nama_kelas||'').trim().slice(0,80),
        cek_status:String(raw.cek_status||'semua'),
        cek_dari:String(raw.cek_dari||'').trim().slice(0,10),
        cek_sampai:String(raw.cek_sampai||'').trim().slice(0,10),
        waktu:sesuaikanWaktuDariPesan(pesan,status,rapikanWaktu(raw.waktu)),alasan:String(raw.alasan||'').trim().slice(0,300),
        confidence:Number.isFinite(confidence)?Math.max(0,Math.min(1,confidence)):0,
        gangguanApiKeys:attempts.filter(x=>x.permanen&&x.perluNotifikasi)
      };
    } catch(e) {
      const info=e&&e.geminiInfo?e.geminiInfo:klasifikasiErrorGemini(e);
      attempts.push({
        key_id:key.id||null,label,http_status:info.httpStatus||null,
        kode:info.kode||'AI_REQUEST_FAILED',detail:String(e&&e.message||e).slice(0,500),
        sementara:info.sementara===true,permanen:info.permanen===true,
        perluNotifikasi:!!info.perluNotifikasi,guard:e&&e.isGeminiGuard===true
      });
      if(!(e&&e.isGeminiGuard)) await catatTokenPemakaianGuru(catatPemakaian,response,'gagal',info.kode||'AI_REQUEST_FAILED');
      lastError=e;
    }
  }
  const allBusy=attempts.length===keys.length&&attempts.every(x=>
    x.guard&&/^GEMINI_GUARD_(BUSY|COOLDOWN|JEDA_ANTAR_PERMINTAAN|BATAS_LOKAL_PER_MENIT|ATTEMPT_MARKER_FAILED)$/.test(String(x.kode||''))
  );
  const err=new Error(allBusy?'Semua API Key Gemini sedang sibuk atau dalam jeda.':'Seluruh API Key Gemini gagal memproses pesan guru.');
  err.code=allBusy?'ALL_GEMINI_KEYS_BUSY':'ALL_GEMINI_KEYS_FAILED';
  err.isGeminiBusy=allBusy;err.attempts=attempts;
  err.semuaSementara=attempts.length>0&&attempts.every(x=>x.sementara);
  err.permanen=attempts.some(x=>x.permanen);err.isGeminiFailover=true;err.cause=lastError||null;
  throw err;
}

function tokensNama(value) {
  return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .toLowerCase().replace(/[^a-z0-9\s]/g,' ').split(/\s+/)
    .filter(x=>x.length>=2&&!['anak','ananda','adik','nak','sdr','sdri','bin','binti'].includes(x));
}
function jarakEdit(a,b) {
  const d=Array.from({length:a.length+1},(_,i)=>[i]);
  for(let j=1;j<=b.length;j++) d[0][j]=j;
  for(let i=1;i<=a.length;i++) for(let j=1;j<=b.length;j++)
    d[i][j]=Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+(a[i-1]===b[j-1]?0:1));
  return d[a.length][b.length];
}
function cocokToken(a,b) {
  if(a===b) return {ok:true,score:1};
  const panjang=Math.max(a.length,b.length),jarak=jarakEdit(a,b);
  const batas=panjang>=5?2:(panjang>=4?1:0);
  if(jarak<=batas) return {ok:true,score:1-jarak/panjang};
  if(Math.min(a.length,b.length)>=4&&(a.startsWith(b)||b.startsWith(a))) {
    const rasio=Math.min(a.length,b.length)/panjang;
    if(rasio>=0.75) return {ok:true,score:rasio*0.96};
  }
  return {ok:false,score:0};
}
function cocokkanSiswa(nama,daftar) {
  const query=tokensNama(nama);
  if(!query.length) return {status:'tidak_ditemukan',kandidat:[]};

  const normalisasiLengkap=value=>tokensNama(value).join(' ');
  const namaDicari=normalisasiLengkap(nama);
  const siswaAktif=daftar||[];

  // Nama lengkap yang sama persis harus menang sebelum pencocokan fuzzy.
  const tepat=siswaAktif.filter(s=>{
    const namaUtama=normalisasiLengkap(s.nama);
    const panggilan=normalisasiLengkap(s.nama_panggilan);
    return namaDicari&&(namaDicari===namaUtama||namaDicari===panggilan);
  });
  if(tepat.length===1)
    return {status:'cocok',siswa:tepat[0],score:1,kandidat:tepat};
  if(tepat.length>1)
    return {status:'ambigu',kandidat:tepat.slice(0,3)};

  // Setiap kata pencarian wajib dipasangkan dengan kata yang berbeda.
  // Ini mencegah satu kata nama dipakai berulang, misalnya:
  // "Mahendra Mahendra" keliru dianggap cocok dengan "Ibrahim Mahendra".
  function skorNama(queryTokens,namaTokens) {
    if(!queryTokens.length||queryTokens.length>namaTokens.length) return null;
    const pilihan=queryTokens.map(q=>namaTokens.map((t,index)=>{
      const hasil=cocokToken(q,t);
      return hasil.ok?{index,score:hasil.score}:null;
    }).filter(Boolean).sort((a,b)=>b.score-a.score));
    if(pilihan.some(x=>!x.length)) return null;

    // Dahulukan kata yang paling sulit dicocokkan agar hasil penugasan stabil.
    const urutan=pilihan.map((opsi,index)=>({opsi,index}))
      .sort((a,b)=>a.opsi.length-b.opsi.length);
    let terbaik=0;
    function cari(pos,dipakai,total) {
      if(pos===urutan.length) {
        terbaik=Math.max(terbaik,total/urutan.length);
        return;
      }
      const item=urutan[pos];
      for(const opsi of item.opsi) {
        if(dipakai.has(opsi.index)) continue;
        dipakai.add(opsi.index);
        cari(pos+1,dipakai,total+opsi.score);
        dipakai.delete(opsi.index);
      }
    }
    cari(0,new Set(),0);
    return terbaik||null;
  }

  const hasil=[];
  for(const siswa of siswaAktif) {
    const variasi=[tokensNama(siswa.nama),tokensNama(siswa.nama_panggilan)]
      .filter(x=>x.length);
    let score=null;
    for(const tokens of variasi) {
      const nilai=skorNama(query,tokens);
      if(nilai!==null&&(score===null||nilai>score)) score=nilai;
    }
    if(score!==null&&score>=0.58) hasil.push({siswa,score});
  }
  hasil.sort((a,b)=>b.score-a.score);
  if(!hasil.length) return {status:'tidak_ditemukan',kandidat:[]};
  const top=hasil[0],second=hasil[1];
  if(second&&top.score-second.score<0.12)
    return {status:'ambigu',kandidat:hasil.slice(0,3).map(x=>x.siswa)};
  return {status:'cocok',siswa:top.siswa,score:top.score,kandidat:hasil.slice(0,3).map(x=>x.siswa)};
}
module.exports={analisisPesanGuru,cocokkanSiswa};
