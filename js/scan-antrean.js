/* antrian scan saat internet putus: disimpan di HP lalu dikirim ulang otomatis */
const AQ_K='antrian_scan';let _aBusy=false;
/* status jaringan: begitu ketahuan putus, scan langsung ke antrian tanpa menunggu server (secepat saat online) */
let _netDown=false,_probeB=false;
const netMati=()=>navigator.onLine===false||_netDown;
function netTandai(mati){const sblm=_netDown;_netDown=!!mati;if(sblm&&!_netDown){try{aqKirim()}catch(e){}}}
const dbqT=(p,ms=3000)=>Promise.race([dbq(p),new Promise((_,j)=>setTimeout(()=>j(new Error('timeout')),ms))]);
/* Diagnosis sementara antrean: seluruh catatan lokal di IndexedDB, tanpa data identitas siswa. */
function catatDiagAntrean(status,detail){
 try{const req=indexedDB.open('scan_latar',1);req.onupgradeneeded=()=>req.result.createObjectStore('kv');
 req.onsuccess=()=>{const d=req.result,t=d.transaction('kv','readwrite'),st=t.objectStore('kv'),g=st.get('log_antrean');
 g.onsuccess=()=>{const a=Array.isArray(g.result)?g.result:[];a.push({status:String(status||'').slice(0,60),detail:String(detail||'').slice(0,220),at:Date.now(),online:navigator.onLine,hidden:document.hidden,antrean:aqBaca().length});st.put(a.slice(-40),'log_antrean');st.put(a[a.length-1],'diag_antrean')};
 t.oncomplete=()=>d.close();t.onerror=t.onabort=()=>d.close();};
 }catch(e){}
}
async function netProbe(){if(!_netDown||_probeB||document.hidden||navigator.onLine===false||!me)return;_probeB=true;catatDiagAntrean('probe_mulai','Uji koneksi Supabase saat antrean dianggap offline.');
 try{await dbqT(db.from('absensi').select('siswa_id').limit(1),2500);catatDiagAntrean('probe_supabase_berhasil','Permintaan baca ringan ke Supabase berhasil.');netTandai(false)}catch(e){catatDiagAntrean('probe_supabase_gagal',String(e&&e.message||e||'gagal'))}finally{_probeB=false}}
setInterval(netProbe,5000);
const sementaraErr=e=>{const m=String((e&&(e.message||e.details))||e||''),c=String((e&&(e.code||e.status))||'');return /jwt|expired|not authenticated|unauthorized|auth session|bad gateway|service unavailable|gateway|temporar|overload|too many|rate limit|upstream|unexpected token|<html|is not valid json/i.test(m)||/^(5\d\d|401|408|429|PGRST301)$/.test(c)};
const jaringanErr=e=>{const m=String((e&&(e.message||e.details))||e||'');return navigator.onLine===false||/failed to fetch|networkerror|network request failed|load failed|fetch failed|timeout|timed out|offline|ERR_INTERNET|ERR_NETWORK/i.test(m)};
const aqBaca=()=>{try{const a=JSON.parse(localStorage.getItem(AQ_K)||'[]');return Array.isArray(a)?a:[]}catch(e){return[]}};
let aqTulis=a=>{try{if(a.length){const v=JSON.stringify(a);localStorage.setItem(AQ_K,v);return localStorage.getItem(AQ_K)===v}localStorage.removeItem(AQ_K);return localStorage.getItem(AQ_K)===null}catch(e){return false}};
const aqJumlah=()=>aqBaca().filter(x=>x.sek===SEK).length;
const aqTeks=()=>{const a=aqBaca().filter(z=>z&&z.row&&z.sek===SEK),off=netMati(),now=Date.now(),n=a.filter(z=>off||now-Date.parse(z.row.jam_datang)>4000).length;return n?'\u23F3 '+n+' scan belum terkirim ke server'+(off?', menunggu internet.':', sedang dikirim ulang.'):''};
const aqHtml=()=>{const t=aqTeks();return `<div id="aqInfo" class="mu" style="display:${t?'block':'none'};text-align:center;margin-top:6px;color:#92400e;font-weight:700">${t}</div>`};
function aqInfo(){const e=$('#aqInfo');if(!e)return;const t=aqTeks();e.style.display=t?'block':'none';e.textContent=t}
setInterval(aqInfo,2000);
function aqTambah(row,sw,ex){const a=aqBaca();if(a.some(x=>x&&x.row&&x.sek===SEK&&x.row.siswa_id===row.siswa_id&&x.row.tanggal===row.tanggal)){aqInfo();return true}a.push(Object.assign({sek:SEK,row,pan:sw.pan||sw.nama,nama:sw.nama||'',n:0},ex||{}));const ok=aqTulis(a);aqInfo();return ok}
const AQ_N=50;
/* _aGalat/_aTunda: jeda bertahap (2, 4, 8... maks 30 detik) setelah galat server sementara, supaya server tidak dihujani permintaan */
let _aUlang=false,_mut=0,_akhirTunggu=false,scanKoreksi=[],_aGalat=0,_aTunda=0;
/* Antrean hanya dikeluarkan jika server memberi hasil definitif. Galat sementara atau hasil tak dikenal tetap disimpan. */
const aqNaik=b=>{const t=Date.now();if(!b.t||t-b.t>8000){b.n=(b.n||0)+1;b.t=t}};
const aqKirimSegera=()=>{if(_aBusy){_aUlang=true;return}aqKirim()};
/* hasil dari server untuk satu scan yang tadi sudah diucapkan "hadir/terlambat" di HP */
function aqHasil(b,r){try{
 if(!r)return;
 const tgl=b.row.tanggal,sid=b.row.siswa_id,st=b.st||cap(b.row.status),jm=b.jm||jamJkt(b.row.jam_datang),pan=b.pan||'',nama=b.nama||'',lo=(S.absen[tgl]||{})[sid],h=String(r.hasil||'').toLowerCase();
 if(h==='dicatat'){
  if(r.status_lama&&cap(r.status_lama)!==(b.lama||''))scanKoreksi.push({j:'ubah',pan,nama,dari:cap(r.status_lama),ke:st,jam:jm})}
 else if(h==='sudah_tercatat'){
  if(r.jam_datang&&Date.parse(r.jam_datang)===Date.parse(b.row.jam_datang))return;/* ini catatan kita sendiri (kirim ulang) */
  const sj=r.jam_datang?jamJkt(r.jam_datang):'-';
  scanKoreksi.push({j:'sudah',pan,nama,lokal:st+' '+jm,server:cap(r.status)+' '+sj});
  if(lo)S.absen[tgl][sid]=Object.assign({},lo,{st:cap(r.status),jam:r.jam_datang?sj:lo.jam,iso:r.jam_datang||lo.iso})}
 else{
  scanKoreksi.push({j:'gagal',pan,nama,alasan:h==='nonaktif'?'Anak berstatus nonaktif, absensi tidak tersimpan.':'Anak tidak ditemukan di sekolah ini, absensi tidak tersimpan.'});
  if(lo&&lo.iso===b.row.jam_datang)delete S.absen[tgl][sid]}
}catch(e){}}
async function aqKirim(){
 if(_aBusy||!me||!SEK||netMati()||Date.now()<_aTunda)return;const q=aqBaca().filter(b=>b&&b.row);if(!q.length){aqTulis([]);return}
 catatDiagAntrean('kirim_mulai','Mencoba kirim antrean. Jumlah lokal='+q.length+'.');_aBusy=true;const kunci=b=>b.sek+'|'+b.row.siswa_id+'|'+b.row.tanggal,selesai=new Set();let ok=0,buang=0,sem=false;
 try{
  const grup={};q.filter(b=>b.sek===SEK).forEach(b=>{(grup[b.row.tanggal]=grup[b.row.tanggal]||[]).push(b)});
  luar:for(const tgl of Object.keys(grup)){const arr=grup[tgl];
   for(let i=0;i<arr.length;i+=AQ_N){const part=arr.slice(i,i+AQ_N);
    try{
     /* 1 permintaan: server mengecek sekaligus menyimpan (yang sudah hadir/terlambat tidak ditimpa).
        Bila ditolak karena data bermasalah, ulangi satu per satu untuk mencari yang bermasalah */
     const kirim=async arr=>{try{const hasil=await dbqT(db.rpc('scan_absen',{p_baris:arr.map(b=>({siswa_id:b.row.siswa_id,tanggal:b.row.tanggal,status:b.row.status,jam_datang:b.row.jam_datang}))}),10000);catatDiagAntrean('rpc_scan_absen_berhasil','Permintaan RPC selesai. Baris='+arr.length+', hasil='+((hasil||[]).length)+'.');return hasil}catch(e){catatDiagAntrean('rpc_scan_absen_gagal',String(e&&e.message||e||'gagal')+'; kode='+String(e&& (e.code||e.status)||''));throw e}},masalah=new Set();
     const olah=(arr,res)=>{const m={};(Array.isArray(res)?res:[]).forEach(r=>{if(r)m[String(r.siswa_id)]=r});const belum=[];
      arr.forEach(b=>{const r=m[String(b.row.siswa_id)],hasil=r&&String(r.hasil||'').toLowerCase();
       if(r&&(hasil==='dicatat'||hasil==='sudah_tercatat')){aqHasil(b,r);selesai.add(kunci(b));ok++}
       else if(r&&['nonaktif','tidak_ditemukan','siswa_tidak_ditemukan'].includes(hasil)){aqHasil(b,r);selesai.add(kunci(b));buang++}
       else{sem=true;if(r&&!b._gagalTercatat){scanKoreksi.push({j:'gagal',pan:b.pan||'',nama:b.nama||'',alasan:'Server memberi hasil yang belum dikenali ('+String(r.hasil||'kosong')+'). Data tetap disimpan di HP dan akan dicoba kembali.'});b._gagalTercatat=true}belum.push(b)}});return belum};
     try{const belum=olah(part,await kirim(part));for(const b of belum){try{if(olah([b],await kirim([b])).length)masalah.add(kunci(b))}catch(e2){if(jaringanErr(e2)||sementaraErr(e2))throw e2;sem=true;masalah.add(kunci(b));aqNaik(b)}}}
     catch(e){if(jaringanErr(e)||sementaraErr(e))throw e;for(const b of part){if(selesai.has(kunci(b)))continue;try{if(olah([b],await kirim([b])).length)masalah.add(kunci(b))}catch(e2){if(jaringanErr(e2)||sementaraErr(e2))throw e2;sem=true;masalah.add(kunci(b));aqNaik(b)}}}
     part.forEach(b=>{if(!selesai.has(kunci(b))){masalah.add(kunci(b));if(b._gagalTercatat)aqNaik(b)}})
    }catch(e){
     if(jaringanErr(e)){_netDown=true;catatDiagAntrean('kirim_gagal_jaringan',String(e&&e.message||e||'network error'));break luar}
     /* galat server/sesi sementara: scan tetap disimpan di HP dan dicoba lagi nanti (dengan jeda bertahap), tidak dihitung gagal */
     if(sementaraErr(e)){sem=true;try{db.auth.getSession().catch(()=>{})}catch(x){}break luar}
     sem=true;part.forEach(b=>aqNaik(b));break luar}
   }
  }
 }finally{
  /* Jangan membuang antrean berdasarkan jumlah percobaan; hanya hasil definitif yang boleh menyelesaikannya. */
  if(sem){_aGalat++;_aTunda=Date.now()+Math.min(30000,2000*Math.pow(2,_aGalat-1))}else if(!_netDown)_aGalat=0;catatDiagAntrean('kirim_selesai','Tersimpan definitif='+ok+', dibuang definitif='+buang+', sisa='+q.filter(b=>!selesai.has(kunci(b))).length+', jaringan_down='+_netDown+', jeda_ms='+Math.max(0,_aTunda-Date.now())+'.');
  const sisa=q.filter(b=>!selesai.has(kunci(b)));
  const lain=aqBaca().filter(x=>x&&x.row&&!q.some(y=>y.sek===x.sek&&y.row.siswa_id===x.row.siswa_id&&y.row.tanggal===x.row.tanggal));
  aqTulis(sisa.concat(lain));_aBusy=false;_mut++;aqInfo();if(_aUlang){_aUlang=false;setTimeout(aqKirim,50)}}
 if(ok&&!scanner&&!usbOn&&!_akhirTunggu)toast(ok+' scan yang tersimpan di HP berhasil dikirim');
 if(buang)toast(buang+' scan tidak bisa disimpan ke server karena anak nonaktif/tidak ditemukan. Lihat rinciannya di ringkasan scan.',false);
 if(scanKoreksi.length&&!scanner&&!usbOn&&!_akhirTunggu){const k=scanKoreksi;scanKoreksi=[];ringkasAkhir([],k,0)}}
/* Uji internet sungguhan ke origin aplikasi; navigator.onLine hanya menjadi petunjuk awal. */
let _diagStatusKoneksi=null,_diagProbeBusy=false;
async function cekKoneksiInternet(){
 if(_diagProbeBusy||document.visibilityState==='prerender')return;
 _diagProbeBusy=true;let online=false,detail='';
 const ctl=typeof AbortController!=='undefined'?new AbortController():null;
 const batas=setTimeout(()=>{if(ctl)ctl.abort()},5000);
 try{
  const r=await fetch(location.origin+'/?diag-koneksi='+Date.now(),{method:'GET',cache:'no-store',credentials:'same-origin',signal:ctl?ctl.signal:undefined});
  online=!!r.ok;detail='Uji ke server aplikasi menghasilkan HTTP '+r.status+'.';
 }catch(e){online=false;detail='Uji internet gagal: '+String(e&&e.message||e||'gagal terhubung').slice(0,140)+'.'}
 finally{clearTimeout(batas);_diagProbeBusy=false}
 const status=online?'internet_online':'internet_offline';
 if(_diagStatusKoneksi===null||_diagStatusKoneksi!==online){
  catatDiagAntrean(status,(_diagStatusKoneksi===null?'Status awal koneksi. ':'Perubahan status koneksi. ')+detail);
  _diagStatusKoneksi=online;
 }
 if(online){netTandai(false);if(aqJumlah()>0)aqKirim()}
 else{netTandai(true)}
}
window.addEventListener('online',()=>{catatDiagAntrean('event_online','Browser mendeteksi jaringan tersedia; sedang memverifikasi akses internet.');cekKoneksiInternet()});
window.addEventListener('offline',()=>{catatDiagAntrean('event_offline','Browser mendeteksi jaringan terputus; status internet akan diverifikasi.');cekKoneksiInternet()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)cekKoneksiInternet()});
cekKoneksiInternet();setInterval(cekKoneksiInternet,10000);
catatDiagAntrean('antrean_diagnosis_aktif','Diagnosis antrean scan aktif; versi sementara.');
setInterval(aqKirim,15000);
