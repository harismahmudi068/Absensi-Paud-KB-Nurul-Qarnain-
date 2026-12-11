(function(){var t=0,full=true,pend=new Set(),tk=0;
function ukur(b){if(b.classList.contains('pil-wrap')||!b.offsetParent)return;if(b.scrollWidth>b.clientWidth+2)b.classList.add('pil-wrap')}
function cek(){t=0;if(full){full=false;pend.clear();document.querySelectorAll('.btn').forEach(ukur);return}var a=Array.from(pend);pend.clear();a.forEach(function(b){if(b.isConnected)ukur(b)})}
function jadwal(){if(!t)t=requestAnimationFrame(cek)}
function penuh(){full=true;jadwal()}
function kumpul(n){if(n.matches&&n.matches('.btn'))pend.add(n);else if(n.closest){var c=n.closest('.btn');if(c)pend.add(c)}if(n.querySelectorAll)n.querySelectorAll('.btn').forEach(function(b){pend.add(b)})}
/* hanya tombol yang baru muncul atau berubah labelnya yang diukur; perubahan teks biasa (mis. jam Scan) diabaikan */
new MutationObserver(function(ms){var ada=false;for(var i=0;i<ms.length;i++){var m=ms[i],tg=m.target;
 if(tg&&tg.nodeType===1&&tg.closest){var c=tg.closest('.btn');if(c){pend.add(c);ada=true}}
 for(var j=0;j<m.addedNodes.length;j++){var n=m.addedNodes[j];if(n.nodeType===1){kumpul(n);ada=true}}}
 if(ada)jadwal()}).observe(document.body,{childList:true,subtree:true});
window.addEventListener('resize',penuh);
document.addEventListener('click',function(){clearTimeout(tk);tk=setTimeout(penuh,150)},true);
jadwal()})();

/* Panel diagnostik Background Sync: menetap sampai ditutup pengguna. */
(function(jalankan){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',jalankan,{once:true});else jalankan()})(function(){
 function simpanKoneksi(jenis,sumber){return new Promise(function(ok){try{const o=indexedDB.open('scan_latar',1);o.onupgradeneeded=function(){if(!o.result.objectStoreNames.contains('kv'))o.result.createObjectStore('kv')};o.onerror=function(){ok(false)};o.onsuccess=function(){const d=o.result;try{const t=d.transaction('kv','readwrite'),st=t.objectStore('kv'),r=st.get('riwayat_koneksi');r.onsuccess=function(){const a=Array.isArray(r.result)?r.result:[];a.push({jenis:jenis,sumber:sumber,at:Date.now()});st.put(a.slice(-30),'riwayat_koneksi')};t.oncomplete=function(){d.close();ok(true)};t.onerror=t.onabort=function(){d.close();ok(false)}}catch(e){d.close();ok(false)}}}catch(e){ok(false)}})}
 window.addEventListener('offline',function(){simpanKoneksi('internet_terputus','halaman_aplikasi')});
 window.addEventListener('online',function(){simpanKoneksi('internet_tersambung','halaman_aplikasi')});
 function baca(k){return new Promise(function(ok){
  try{const o=indexedDB.open('scan_latar',1);o.onupgradeneeded=function(){if(!o.result.objectStoreNames.contains('kv'))o.result.createObjectStore('kv')};o.onerror=function(){ok(null)};o.onsuccess=function(){const d=o.result;try{const r=d.transaction('kv','readonly').objectStore('kv').get(k);r.onsuccess=function(){ok(r.result||null);d.close()};r.onerror=function(){d.close();ok(null)}}catch(e){d.close();ok(null)}}}catch(e){ok(null)}
 })}
 const box=document.createElement('section');box.id='diag-scan-latar';
 box.style.cssText='position:fixed;z-index:99999;left:12px;right:12px;bottom:12px;max-width:560px;margin:0 auto;background:#102b25;color:#fff;border:1px solid #5d9b83;border-radius:14px;padding:14px;box-shadow:0 5px 24px #0006;font:13px/1.45 system-ui,sans-serif;max-height:48vh;overflow:auto';
 const judul=document.createElement('div');judul.textContent='Diagnostik Sinkronisasi Latar';judul.style.cssText='font-weight:800;font-size:15px;margin-bottom:8px;cursor:grab;touch-action:none;user-select:none';judul.title='Tarik judul ini ke atas atau ke bawah untuk memindahkan kartu';
 const isi=document.createElement('div');isi.textContent='Memuat catatan diagnostik…';isi.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;margin-bottom:12px';
 const aksi=document.createElement('div');aksi.style.cssText='display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap';
 const perbarui=document.createElement('button');perbarui.type='button';perbarui.textContent='Perbarui';perbarui.style.cssText='border:0;border-radius:8px;padding:8px 13px;background:#d7eee3;color:#123;font-weight:700';
 const salin=document.createElement('button');salin.type='button';salin.textContent='Salin';salin.style.cssText='border:1px solid #9bb9ad;border-radius:8px;padding:8px 13px;background:transparent;color:#fff;font-weight:700';
 const tutup=document.createElement('button');tutup.type='button';tutup.textContent='Tutup';tutup.style.cssText='border:1px solid #9bb9ad;border-radius:8px;padding:8px 13px;background:transparent;color:#fff;font-weight:700';
 aksi.append(perbarui,salin,tutup);box.append(judul,isi,aksi);
 function salinTeks(){const teks=judul.textContent+'\n\n'+isi.textContent;function selesai(){salin.textContent='Tersalin';setTimeout(function(){salin.textContent='Salin'},1600)}function gagal(){salin.textContent='Gagal menyalin';setTimeout(function(){salin.textContent='Salin'},1800)}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(teks).then(selesai).catch(function(){fallback()})}else fallback();function fallback(){try{const ta=document.createElement('textarea');ta.value=teks;ta.style.cssText='position:fixed;left:-9999px;top:0';document.body.appendChild(ta);ta.select();const ok=document.execCommand('copy');ta.remove();if(ok)selesai();else gagal()}catch(e){gagal()}}}
 salin.addEventListener('click',salinTeks);
 let geser=null;judul.addEventListener('pointerdown',function(e){if(e.button!==0)return;const r=box.getBoundingClientRect();geser={id:e.pointerId,y:e.clientY,top:r.top};judul.style.cursor='grabbing';try{judul.setPointerCapture(e.pointerId)}catch(x){}e.preventDefault()});judul.addEventListener('pointermove',function(e){if(!geser||e.pointerId!==geser.id)return;const top=Math.max(0,Math.min(window.innerHeight-box.offsetHeight,geser.top+e.clientY-geser.y));box.style.top=top+'px';box.style.bottom='auto';box.style.margin='0'});function akhiriGeser(e){if(geser&&(!e||e.pointerId===geser.id)){geser=null;judul.style.cursor='grab'}}judul.addEventListener('pointerup',akhiriGeser);judul.addEventListener('pointercancel',akhiriGeser);window.addEventListener('resize',function(){if(box.style.top){const top=Math.max(0,Math.min(window.innerHeight-box.offsetHeight,parseFloat(box.style.top)||0));box.style.top=top+'px'}});
 function waktu(v){try{return new Date(v).toLocaleString('id-ID')}catch(e){return '-'}}
 async function muat(){
  isi.textContent='Memeriksa catatan…';
  const d=await baca('diag'),hal=await baca('diag_page'),data=await baca('data'),net=await baca('riwayat_koneksi');
  let tags='tidak dapat diperiksa';
  try{const reg=await navigator.serviceWorker.getRegistration();if(reg&&reg.sync&&typeof reg.sync.getTags==='function'){const a=await reg.sync.getTags();tags=a.includes('kirim-scan')?'Masih menunggu':'Tidak ada tag menunggu / tidak didukung'}}catch(e){}
  isi.textContent=(hal?'Proses aplikasi: '+String(hal.status||'').replace(/_/g,' ')+'\nWaktu: '+waktu(hal.at)+'\nDetail: '+String(hal.detail||'-')+'\n':'Proses aplikasi: belum ada catatan.\n')+(d?'Service Worker: '+String(d.status||'tidak diketahui').replace(/_/g,' ')+'\nWaktu: '+waktu(d.at)+'\nDetail: '+String(d.detail||'-')+'\n':'Service Worker: belum menerima pekerjaan.\n')+'Status pendaftaran antrean: '+tags+'\nJumlah baris snapshot saat ini: '+(data&&Array.isArray(data.rows)?data.rows.length:0)+'\nRiwayat koneksi (terbaru):\n'+(Array.isArray(net)&&net.length?net.slice(-8).reverse().map(function(x){return String(x.jenis).replace(/_/g,' ')+' — '+waktu(x.at)+' ('+x.sumber+')'}).join('\n'):'Belum ada perubahan koneksi tercatat.');
 }
 perbarui.addEventListener('click',muat);tutup.addEventListener('click',function(){box.remove()});
 document.body.appendChild(box);setTimeout(muat,700);
});
 
/* Salinan antrean scan untuk dikirim service worker (Background Sync) */
(function(jalankan){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',jalankan,{once:true});else jalankan()})(function(){
 function idb(mode,kerja){return new Promise(function(ok,gagal){
  const o=indexedDB.open('scan_latar',1);
  o.onupgradeneeded=function(){o.result.createObjectStore('kv')};
  o.onerror=function(){gagal(o.error)};
  o.onsuccess=function(){const d=o.result,t=d.transaction('kv',mode),r=kerja(t.objectStore('kv'));
   t.oncomplete=function(){d.close();ok(r&&r.result)};t.onerror=t.onabort=function(){d.close();gagal(t.error)}}})}
 const PASTI=['dicatat','sudah_tercatat','nonaktif','tidak_ditemukan'];
 async function catatHalaman(status,detail){try{await idb('readwrite',function(st){return st.put({status:status,detail:String(detail||''),at:Date.now()},'diag_page')})}catch(e){}}
 if(!('serviceWorker' in navigator)||!navigator.locks||typeof aqTambah!=='function'||typeof aqTulis!=='function'){catatHalaman('prasyarat_tidak_tersedia','serviceWorker='+('serviceWorker' in navigator)+', Web Locks='+!!navigator.locks+', aqTambah='+typeof aqTambah+', aqTulis='+typeof aqTulis);return;}
 const kunci=function(sek,r){return[sek,r.siswa_id,r.tanggal,r.jam_datang].join('|')};
 const dbqLama=dbq;
 dbq=function(p){
  if(!navigator.locks||!p||!p.url||!p.url.pathname||!p.url.pathname.endsWith('/rpc/scan_absen'))return dbqLama(p);
  const sek=SEK;
  return navigator.locks.request('kirim-scan',async function(){
   let h={};try{h=await idb('readonly',function(s){return s.get('hasil')})||{}}catch(e){}
   const sudah=[],sisa=[],baris=p.body&&p.body.p_baris;
   if(!Array.isArray(baris))return dbqLama(p);
   baris.forEach(function(r){const x=h[kunci(sek,r)];if(x)sudah.push(x);else sisa.push(r)});
   if(!sisa.length)return sudah;
   const bodyAsli=p.body;p.body={p_baris:sisa};
   try{
    const res=await dbqLama(p);
    (res||[]).forEach(function(x,i){if(x&&sisa[i]&&PASTI.includes(x.hasil))h[kunci(sek,sisa[i])]=Object.assign({},x,{_asal_sinkronisasi:'aplikasi',_asal_waktu:Date.now()})});
    try{await idb('readwrite',function(st){return st.put(h,'hasil')})}catch(e){}
    return sudah.concat(res||[]);
   }finally{p.body=bodyAsli}
  })};

 /* Serialisasi cermin agar snapshot lama tidak menimpa snapshot terbaru. */
 let salinJanji=Promise.resolve();
 async function cermin(){
  await catatHalaman('cermin_mulai','Memulai pembacaan antrean.');
  if(!me||!SEK){await catatHalaman('sesi_atau_sekolah_tidak_tersedia','me='+!!me+', sekolah='+String(SEK||''));return;}
  let sesi=(await db.auth.getSession()).data.session;
  if(!sesi){await catatHalaman('sesi_login_tidak_ada','Supabase tidak mengembalikan sesi login.');return;}
  if(!sesi.expires_at||Number(sesi.expires_at)*1000<Date.now()+60000){
   const baru=await db.auth.refreshSession();
   if(baru.error)throw baru.error;
   sesi=baru.data.session;if(!sesi){await catatHalaman('refresh_tidak_menghasilkan_sesi','Refresh sesi tidak menghasilkan sesi baru.');return;}
  }
  const mentah=aqBaca();
  const semua=mentah.filter(function(b){return b&&b.row&&b.sek});
  const rows=semua.filter(function(b){return b.sek===SEK}).map(function(b){return{sek:b.sek,row:b.row}});
  await catatHalaman('antrean_dibaca','Data antrean lokal='+mentah.length+', format valid='+semua.length+', sekolah aktif='+rows.length+'.');
  await navigator.locks.request('kirim-scan',async function(){
   const lama=(await idb('readonly',function(st){return st.get('hasil')}))||{},aktif={};
   semua.forEach(function(b){const key=kunci(b.sek,b.row);if(lama[key])aktif[key]=lama[key]});
   await idb('readwrite',function(st){return st.put({url:URL_SB,key:KEY_SB,token:sesi.access_token,exp:Number(sesi.expires_at||0)*1000,rows:rows},'data')});
   await idb('readwrite',function(st){return st.put(aktif,'hasil')});
  });
  await catatHalaman('snapshot_disimpan','Snapshot berhasil disimpan. Jumlah baris='+rows.length+'.');
  if(!rows.length){await catatHalaman('snapshot_kosong','Tidak ada antrean untuk sekolah aktif pada saat cermin dijalankan.');return;}
  const reg=await navigator.serviceWorker.ready;
  if(!reg.sync||typeof reg.sync.register!=='function'){await catatHalaman('background_sync_tidak_didukung','Browser tidak menyediakan API Background Sync.');try{if(typeof toast==='function')toast('Browser ini tidak mendukung Background Sync. Scan tetap tersimpan di HP; buka aplikasi kembali saat internet tersedia.',false)}catch(e){}return;}
  await reg.sync.register('kirim-scan');
  await catatHalaman('tag_terdaftar','Tag kirim-scan berhasil didaftarkan.');
 }
 function salin(){salinJanji=salinJanji.catch(function(){}).then(cermin).catch(async function(e){await catatHalaman('cermin_gagal',String(e&&e.message||e));try{if(typeof toast==='function'&&aqJumlah()>0)toast('Pendaftaran sinkronisasi latar gagal: '+String(e&&e.message||e)+'. Antrean tetap tersimpan di HP; buka aplikasi kembali saat internet tersedia.',false)}catch(x){}});return salinJanji}
 async function tampilkanDiagnostik(){
  try{
   const d=await idb('readonly',function(st){return st.get('diag')});
   const reg=await navigator.serviceWorker.getRegistration();
   let tags=[];try{if(reg&&reg.sync&&typeof reg.sync.getTags==='function')tags=await reg.sync.getTags()}catch(e){}
   const menunggu=tags.indexOf('kirim-scan')>=0?'ya':'tidak / tidak didukung';
   if(!d){if(typeof toast==='function'&&aqJumlah()>0)toast('Diagnostik latar: belum ada catatan dari Service Worker. Tag antrean menunggu: '+menunggu+'.',false);return}
   const waktu=new Date(d.at||Date.now()).toLocaleString('id-ID');
   const status=String(d.status||'tidak diketahui').replace(/_/g,' ');
   if(typeof toast==='function')toast('Diagnostik latar terakhir: '+status+'. '+String(d.detail||'')+' ('+waktu+'). Tag menunggu: '+menunggu+'.',false);
  }catch(e){}
 }
 const tulisAsli=aqTulis;
 aqTulis=function(a){const ok=tulisAsli(a);if(ok)salin();return ok};
 document.addEventListener('visibilitychange',salin);
 window.addEventListener('online',salin);
 window.addEventListener('pageshow',salin);
 db.auth.onAuthStateChange(function(){salin()});
 setTimeout(salin,6000);
 // Diagnostik ditampilkan melalui panel menetap di atas.
});