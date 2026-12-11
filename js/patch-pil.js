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

 /* Panel diagnosis otomatis dengan tombol salin. */
 async function bacaDiag(k){try{return await idb('readonly',function(st){return st.get(k)})}catch(e){return null}}
 function buatPanel(){
  if(document.getElementById('diag-antrean-panel'))return;
  const wrap=document.createElement('div');wrap.id='diag-antrean-panel';
  wrap.style.cssText='position:fixed;z-index:9999;right:10px;bottom:12px;width:min(410px,calc(100vw - 20px));font:12px system-ui;color:#183126;';
  const toggle=document.createElement('button');toggle.type='button';toggle.textContent='🧪 Diagnosis antrean';toggle.style.cssText='border:0;border-radius:22px;padding:10px 14px;background:#14532d;color:white;font-weight:700;box-shadow:0 2px 12px #0003;float:right;';
  const box=document.createElement('div');box.style.cssText='display:none;clear:both;margin-bottom:8px;background:#fff;border:1px solid #b8c9bd;border-radius:12px;box-shadow:0 3px 18px #0003;padding:10px;max-height:58vh;overflow:auto;';
  const head=document.createElement('div');head.style.cssText='display:flex;gap:8px;align-items:center;justify-content:space-between;margin-bottom:8px;font-weight:800';head.textContent='Diagnosis koneksi & antrean';
  const actions=document.createElement('div');actions.style.cssText='display:flex;gap:6px;flex-shrink:0';
  const copy=document.createElement('button');copy.type='button';copy.textContent='Salin Diagnosis';copy.style.cssText='border:0;border-radius:7px;padding:6px 9px;background:#14532d;color:white;font-weight:700';
  const close=document.createElement('button');close.type='button';close.textContent='Tutup';close.style.cssText='border:0;border-radius:7px;padding:6px 9px;background:#e5eee8;color:#183126;font-weight:700';
  actions.append(copy,close);head.append(actions);
  const status=document.createElement('div');status.style.cssText='padding:8px 10px;border-radius:8px;background:#eef5ef;margin-bottom:8px;font-weight:800';
  const info=document.createElement('pre');info.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font:11px/1.5 ui-monospace,monospace;color:#263b30';
  box.append(head,status,info);wrap.append(box,toggle);document.body.appendChild(wrap);
  let teksDiagnosis='',memuat=false,timer=null;
  async function muat(){
   if(memuat||box.style.display==='none')return;memuat=true;
   try{
    const keys=['diag_antrean','log_antrean','diag_page','diag','diag_koneksi_sw'];
    const vals=await Promise.all(keys.map(bacaDiag));
    let tags=[];try{const reg=await navigator.serviceWorker.getRegistration();if(reg&&reg.sync&&reg.sync.getTags)tags=await reg.sync.getTags()}catch(e){}
    const log=Array.isArray(vals[1])?vals[1]:[];
    const koneksi=log.slice().reverse().find(x=>/^internet_(online|offline)$/.test(String(x.status||'')));
    const online=koneksi?String(koneksi.status)==='internet_online':navigator.onLine;
    status.textContent='Koneksi internet: '+(online?'ONLINE':'OFFLINE')+(koneksi?' · '+new Date(koneksi.at).toLocaleString('id-ID'):' · menunggu pemeriksaan pertama');
    status.style.background=online?'#e7f5e9':'#fff0ed';status.style.color=online?'#166534':'#b42318';
    const lines=['Waktu panel diperbarui: '+new Date().toLocaleString('id-ID'),'Status hasil uji internet: '+(online?'ONLINE':'OFFLINE'),'navigator.onLine (indikator browser): '+navigator.onLine,'Halaman di latar: '+document.hidden,'Antrean lokal sekolah aktif: '+(typeof aqJumlah==='function'?aqJumlah():'tidak tersedia'),'Tag Background Sync kirim-scan: '+(tags.includes('kirim-scan')?'terdaftar':'tidak terdaftar / tidak didukung'),'','=== Riwayat perubahan koneksi ==='];
    const riwayat=log.filter(x=>/^internet_(online|offline)$/.test(String(x.status||''))).slice(-30);
    if(!riwayat.length)lines.push('Belum ada perubahan koneksi yang tercatat.');
    riwayat.forEach(x=>lines.push(new Date(x.at).toLocaleString('id-ID')+' | '+(x.status==='internet_online'?'ONLINE':'OFFLINE')+(x.detail?' | '+x.detail:'')));
    const labels=['Kejadian antrean terbaru','Riwayat kejadian antrean','Proses salin halaman','Service Worker scan','Uji koneksi Service Worker'];
    keys.forEach((k,i)=>{
     lines.push('','=== '+labels[i]+' ===');const v=vals[i];
     if(!v){lines.push('Belum ada catatan.');return}
     const arr=Array.isArray(v)?v.slice(-20):[v];
     arr.forEach(x=>{if(!x)return;lines.push((x.at?new Date(x.at).toLocaleString('id-ID')+' | ':'')+String(x.status||'')+(x.detail?' | '+String(x.detail):''))});
    });
    teksDiagnosis=lines.join('\n');info.textContent=teksDiagnosis;
   }catch(e){teksDiagnosis='Gagal membaca diagnosis: '+String(e&&e.message||e);info.textContent=teksDiagnosis}
   finally{memuat=false}
  }
  async function salinDiagnosis(){
   await muat();
   try{
    if(navigator.clipboard&&navigator.clipboard.writeText)await navigator.clipboard.writeText(teksDiagnosis);
    else{const ta=document.createElement('textarea');ta.value=teksDiagnosis;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();const ok=document.execCommand('copy');ta.remove();if(!ok)throw new Error('Fitur salin tidak diizinkan browser');}
    copy.textContent='Tersalin ✓';setTimeout(()=>copy.textContent='Salin Diagnosis',1600);
   }catch(e){copy.textContent='Gagal menyalin';setTimeout(()=>copy.textContent='Salin Diagnosis',1800)}
  }
  toggle.addEventListener('click',function(){box.style.display=box.style.display==='none'?'block':'none';if(box.style.display==='block'){muat();if(!timer)timer=setInterval(muat,3000)}else if(timer){clearInterval(timer);timer=null}});
  copy.addEventListener('click',salinDiagnosis);close.addEventListener('click',function(){box.style.display='none';if(timer){clearInterval(timer);timer=null}});
 }
 setTimeout(buatPanel,1200);

 const tulisAsli=aqTulis;
 aqTulis=function(a){const ok=tulisAsli(a);if(ok)salin();return ok};
 document.addEventListener('visibilitychange',salin);
 window.addEventListener('online',salin);
 window.addEventListener('pageshow',salin);
 db.auth.onAuthStateChange(function(){salin()});
 setTimeout(salin,6000);
 // Diagnostik ditampilkan melalui panel menetap di atas.
});
