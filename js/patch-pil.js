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
document.addEventListener('DOMContentLoaded',function(){
 if(!('serviceWorker' in navigator)||!('SyncManager' in window)||!navigator.locks||typeof aqTambah!=='function')return;
 function idb(mode,kerja){return new Promise(function(ok,gagal){
  const o=indexedDB.open('scan_latar',1);
  o.onupgradeneeded=function(){o.result.createObjectStore('kv')};
  o.onerror=function(){gagal(o.error)};
  o.onsuccess=function(){const d=o.result,t=d.transaction('kv',mode),r=kerja(t.objectStore('kv'));
   t.oncomplete=function(){d.close();ok(r.result)};t.onerror=t.onabort=function(){d.close();gagal(t.error)}}})}

 /* semua pengiriman halaman ke scan_absen lewat kunci yang sama dengan service worker */
 const PASTI=['dicatat','sudah_tercatat','nonaktif','tidak_ditemukan'];
 const kunci=function(sek,r){return[sek,r.siswa_id,r.tanggal,r.jam_datang].join('|')};
 const dbqLama=dbq;
 dbq=function(p){
  if(!navigator.locks||!p||!p.url||!p.url.pathname.endsWith('/rpc/scan_absen'))return dbqLama(p);
  const sek=SEK;
  return navigator.locks.request('kirim-scan',async function(){
   let h={};try{h=await idb('readonly',function(s){return s.get('hasil')})||{}}catch(e){}
   const sudah=[],sisa=[];
   p.body.p_baris.forEach(function(r){const x=h[kunci(sek,r)];if(x)sudah.push(x);else sisa.push(r)});
   if(!sisa.length)return sudah; /* sudah dikirim: pakai jawaban server yang tersimpan */
   p.body={p_baris:sisa};
   let t;const res=await Promise.race([dbqLama(p),new Promise(function(_,j){t=setTimeout(function(){j(new Error('timeout'))},12000)})]).finally(function(){clearTimeout(t)});
   (res||[]).forEach(function(x,i){if(x&&sisa[i]&&PASTI.includes(x.hasil))h[kunci(sek,sisa[i])]=x});
   try{const baru=Object.fromEntries(Object.entries(h).slice(-500));await idb('readwrite',function(s){return s.put(baru,'hasil')})}catch(e){}
   return sudah.concat(res)})};

 async function cermin(){
  if(!me||!SEK)return;
  const s=(await db.auth.getSession()).data.session;if(!s)return;
  const rows=aqBaca().filter(function(b){return b&&b.row&&b.sek===SEK}).map(function(b){return{sek:b.sek,row:b.row}});
  await idb('readwrite',function(k){return k.put({url:URL_SB,key:KEY_SB,token:s.access_token,exp:s.expires_at*1000,rows:rows},'data')});
  if(rows.length)await(await navigator.serviceWorker.ready).sync.register('kirim-scan')}
 const salin=function(){cermin().catch(function(){})};
 const tambahAsli=aqTambah;
 aqTambah=function(){const r=tambahAsli.apply(this,arguments);salin();return r};
 document.addEventListener('visibilitychange',salin);
 /* sesi diperbarui atau login lagi: salin token baru dan daftarkan ulang */
 db.auth.onAuthStateChange(function(){setTimeout(salin,1000)});
 setTimeout(salin,6000);
});
