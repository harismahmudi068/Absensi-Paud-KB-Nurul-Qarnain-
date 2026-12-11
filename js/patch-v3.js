(function(){function fx(e){var s=e.target&&e.target.closest?e.target.closest('select'):null;if(!s||s.disabled)return;s.classList.remove('click-fx');void s.offsetWidth;s.classList.add('click-fx');clearTimeout(s._fxT);s._fxT=setTimeout(function(){s.classList.remove('click-fx')},420)}document.addEventListener('pointerdown',fx,true);document.addEventListener('change',fx,true)})();

/* Perbaikan scan. Dipasang setelah semua skrip dimuat. Untuk membatalkan: hapus blok di bawah ini. */
document.addEventListener('DOMContentLoaded',function(){
 if(typeof onScan!=='function'||typeof usbKirim!=='function'||typeof dbq!=='function')return;

 /* 1a. pengecekan "sudah tercatat" dibatasi 3 detik, bila gagal pakai data di HP */
 const dbqAsli=dbq;
 dbq=function(p){
  const u=p&&p.url;
  if(!busy||!u||!u.pathname||!u.pathname.endsWith('/rest/v1/absensi')||!u.searchParams.has('tanggal')||!String(u.searchParams.get('siswa_id')).startsWith('eq.'))return dbqAsli(p);
  const sid=u.searchParams.get('siswa_id').slice(3),tgl=String(u.searchParams.get('tanggal')).slice(3),c=(S.absen[tgl]||{})[sid];
  if(!c)return dbqAsli(p);
  let t;return Promise.race([dbqAsli(p),new Promise(function(_,j){t=setTimeout(j,3000)})])
   .catch(function(){return{status:String(c.st).toLowerCase(),cara:c.cara,catatan:c.cat,jam_datang:c.iso}})
   .finally(function(){clearTimeout(t)})};

 /* 4. jam server (dari Vercel). Dipakai bila jam HP selisih lebih dari 2 menit */
 let selisih=0,diberitahu=false;
 try{selisih=Number(localStorage.getItem('selisih_jam'))||0}catch(e){}
 async function cekJam(){try{
  const a=Date.now(),r=await fetch('/manifest-absensi.webmanifest?jam='+a,{method:'HEAD',cache:'no-store'}),b=Date.now(),s=Date.parse(r.headers.get('date'));
  if(!r.ok||!s||b-a>5000||Number(r.headers.get('age')||0)>5)return;
  const d=s-(a+b)/2;selisih=Math.abs(d)>120000?Math.round(d):0;
  try{localStorage.setItem('selisih_jam',selisih)}catch(e){}
  if(selisih&&!diberitahu){diberitahu=true;toast('Jam HP tidak tepat. Scan memakai jam server, mohon betulkan jam HP.',false)}
 }catch(e){}}
 const D=Date;let pakai=0;
 async function denganJamServer(f){
  if(!pakai++&&selisih)window.Date=class extends D{constructor(...a){if(a.length)super(...a);else super(D.now()+selisih)}};
  try{return await f()}finally{if(!--pakai)window.Date=D}}

 /* 1b. kartu yang datang saat proses sebelumnya belum selesai diberi tanda */
 const scanAsli=onScan;let diproses='',ingat=0,ulang=false;
 /* diucapkan setelah hasil scan sebelumnya (tanpa cancel, supaya tidak saling memotong) */
 function ucapUlang(){try{const x=new SpeechSynthesisUtterance('Kartu tadi belum terbaca, scan ulang'),v=suaraPilih();x.lang='id-ID';x.rate=SUARA.r;x.pitch=SUARA.p;if(v)x.voice=v;speechSynthesis.speak(x)}catch(e){}}
 onScan=function(mentah,usb){
  if(busy){
   if(!_scanMenutup&&mentah!==diproses&&D.now()-ingat>2000){ingat=D.now();ulang=true;toast('Tunggu sebentar, lalu scan ulang kartu tadi',false);try{beep(false)}catch(e){}}
   return Promise.resolve()}
  diproses=mentah;return denganJamServer(function(){return scanAsli(mentah,usb===true)}).finally(function(){if(ulang){ulang=false;ucapUlang()}})};
 const usbAsli=usbKirim;
 usbKirim=function(raw){return denganJamServer(function(){return usbAsli(raw)})};

 /* 2. lindungi penyimpanan, kirim saat aplikasi dibuka, peringatan di Dashboard */
 try{navigator.storage.persist().catch(function(){})}catch(e){}
 function kirim(){if(!document.hidden){cekJam();try{aqKirim()}catch(e){}}}
 document.addEventListener('visibilitychange',kirim);
 window.addEventListener('online',cekJam);
 setTimeout(kirim,4000);
 setInterval(function(){
  let n=0;try{if(me&&SEK&&view==='dashboard')n=aqJumlah()}catch(e){}
  let el=document.getElementById('aqDash');
  if(!n){if(el)el.remove();return}
  const v=document.getElementById('v');if(!v)return;
  if(!el){el=document.createElement('div');el.id='aqDash';el.className='note';el.style.cssText='margin-bottom:12px;font-weight:700;border-color:#d97706'}
  el.textContent='\u23F3 '+n+' scan belum terkirim ke server. Sambungkan internet dan jangan hapus data aplikasi.';
  if(v.firstChild!==el)v.prepend(el)},2000);
});
