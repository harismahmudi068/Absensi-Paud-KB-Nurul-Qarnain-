/* ringkasan di akhir sesi scan: perubahan status + koreksi dari server, dalam satu jendela */
function ringkasAkhir(u,k,sisa){
 /* perubahan status dari server menggantikan catatan lokal yang sama (anak + jam) supaya tidak tampil dua kali */
 const ku=k.filter(z=>z.j==='ubah'),kk=new Set(ku.map(z=>z.pan+'|'+z.jam)),ub=u.filter(z=>!kk.has(z.pan+'|'+z.jam)).concat(ku),sd=k.filter(z=>z.j==='sudah'),gl=k.filter(z=>z.j==='gagal');
 if(!ub.length&&!sd.length&&!gl.length&&!sisa)return;let h='';
 if(ub.length)h+='<div class="note">'+ub.length+' anak sebelumnya sudah punya status, dan statusnya kini diganti otomatis berdasarkan hasil scan.</div>'+tab(['Anak','Status semula','Sekarang','Jam'],ub.map(z=>`<tr><td><b>${esc(z.pan)}</b><div class="mu">${esc(z.nama)}</div></td><td>${badge(z.dari)}</td><td>${badge(z.ke)}</td><td>${esc(z.jam)}</td></tr>`).join(''));
 if(sd.length)h+='<div class="note" style="margin-top:12px">'+sd.length+' anak ternyata sudah tercatat dari perangkat lain (atau diubah guru) sebelum scan ini. Data di server dipertahankan, jadi absensi anak tetap benar.</div>'+tab(['Anak','Terdengar saat scan','Tercatat di server'],sd.map(z=>`<tr><td><b>${esc(z.pan)}</b><div class="mu">${esc(z.nama)}</div></td><td>${esc(z.lokal)}</td><td>${esc(z.server)}</td></tr>`).join(''));
 if(gl.length)h+='<div class="note" style="margin-top:12px;border-color:#d83d4d">'+gl.length+' scan tidak tersimpan di server.</div>'+tab(['Anak','Keterangan'],gl.map(z=>`<tr><td><b>${esc(z.pan)}</b><div class="mu">${esc(z.nama)}</div></td><td>${esc(z.alasan)}</td></tr>`).join(''));
 if(sisa)h+='<div class="note" style="margin-top:12px">'+sisa+' scan masih tersimpan di HP dan akan dikirim otomatis saat koneksi memungkinkan.</div>';
 info('Ringkasan sesi scan',h)}
let _scanMenutup=false,_scanBatal=false,_scanAlasan='';
function scanTutupOverlay(tampil,teks){
 let e=document.getElementById('scanTutupOverlay');
 if(!tampil){if(e)e.remove();return}
 if(!e){e=document.createElement('div');e.id='scanTutupOverlay';e.style.cssText='position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,.62);display:flex;align-items:center;justify-content:center;padding:20px';
  e.innerHTML='<div style="background:var(--card,#fff);color:var(--tx,#172033);border-radius:16px;padding:24px 22px;max-width:340px;width:100%;text-align:center;box-shadow:0 12px 40px #0004"><div class="spin" style="margin:0 auto 14px"></div><b>Menyelesaikan antrean scan...</b><div id="scanTutupDetail" class="mu" style="margin-top:8px">Mohon jangan tutup halaman.</div><button type="button" id="scanTutupBatal" style="margin-top:16px;padding:9px 20px;border-radius:10px;border:1px solid #94a3b8;background:transparent;color:inherit;font:inherit;font-weight:700;cursor:pointer">Batal</button></div>';document.body.appendChild(e);
  const bt=e.querySelector('#scanTutupBatal');if(bt)bt.onclick=()=>{_scanBatal=true;bt.disabled=true;bt.textContent='Membatalkan...'}}
 const d=e.querySelector('#scanTutupDetail');if(d)d.textContent=teks||'Mohon jangan tutup halaman.';
}
/* menunggu antrean terkirim. Tidak menampilkan toast/ringkasan: alasan gagal disimpan di _scanAlasan.
   tunggu=true (tombol Selesai scan): bila internet terputus, TIDAK menyerah, terus menunggu sampai internet kembali atau pengguna menekan Batal (batas 30 detik hanya dihitung saat online). */
async function scanAkhir(u,tunggu){
 _akhirTunggu=true;_scanAlasan='';
 try{let batas=tunggu?Infinity:Date.now()+30000;
  /* permintaan Selesai scan dari pengguna = percobaan baru: hapus jeda galat sebelumnya */
  if(typeof _aGalat!=='undefined'){_aGalat=0;_aTunda=0}
  while(aqJumlah()>0){
   if(_scanBatal)throw new Error('Dibatalkan.');
   if(netMati()){
    if(!tunggu)throw new Error('Koneksi internet terputus.');
    scanTutupOverlay(true,'Internet terputus. '+aqJumlah()+' scan menunggu dikirim. Akan dilanjutkan otomatis begitu internet kembali. Jangan tutup aplikasi.');
    await new Promise(r=>setTimeout(r,500));continue}
   if(Date.now()>=batas)break;
   if(!tunggu&&typeof _aGalat!=='undefined'&&_aGalat>=3)throw new Error('Server sedang bermasalah.');
   if(!_aBusy)await aqKirim();
   scanTutupOverlay(true,'Menyimpan '+aqJumlah()+' scan yang masih menunggu. Mohon tunggu.');
   await new Promise(r=>setTimeout(r,250));
  }
  if(aqJumlah()>0)throw new Error('Sebagian scan belum mendapat konfirmasi dari server.');
  return true;
 }catch(e){_scanAlasan=(e&&e.message)||'Antrean belum berhasil diselesaikan.';return false}
 finally{_akhirTunggu=false}
}
/* dipakai mode kamera DAN mode USB scanner. Sesi HANYA boleh ditutup bila SEMUA scan sudah tersimpan di server (tidak ada opsi "kirim nanti").
   Hasil: array perubahan status sesi (untuk dibuang dari scanUbah) bila antrean kosong dan ringkasan sudah ditampilkan, atau null bila sesi tetap terbuka */
async function scanSelesaikan(){
 const u=scanUbah.slice();let ok=false;
 if(!_scanBatal)ok=await scanAkhir(u,true);
 if(!ok){
  scanTutupOverlay(false);
  toast(_scanBatal?'Dibatalkan. Sesi scan tetap terbuka dan antrean terus dikirim di belakang layar.':(_scanAlasan+' Sesi scan tetap terbuka sampai semua scan tersimpan di server. Tekan Selesai scan untuk mencoba lagi.'),false);
  return null;
 }
 const k=scanKoreksi;scanKoreksi=[];ringkasAkhir(u,k,aqJumlah());
 return u;
}
/* peringatan bila halaman ditutup/dimuat ulang saat masih ada scan yang belum terkirim (tidak berlaku bila aplikasi digeser/ditutup paksa dari HP) */
window.addEventListener('beforeunload',e=>{try{if(me&&SEK&&aqJumlah()>0){e.preventDefault();e.returnValue=''}}catch(x){}});
/* penyegaran cache absensi hari ini, HANYA selama berada di scanner (awal sesi, tiap 2 menit, saat layar aktif lagi) */
let _segB=false;
async function scanSegarkan(){
 if(_segB||!me||!SEK||!(scanner||usbOn)||document.hidden||netMati()||_aBusy||busy)return;
 _segB=true;const m0=_mut,tg=TODAY;
 try{let rows=[],from=0;for(;;){const d=await dbq(db.from('absensi').select('siswa_id,status,cara,catatan,jam_datang').eq('tanggal',tg).order('id').range(from,from+999));rows=rows.concat(d);if(d.length<1000)break;from+=1000}
  if(m0!==_mut||_aBusy||busy||tg!==TODAY||!(scanner||usbOn))return;/* ada scan/pengiriman selama mengambil data: hasil ini basi, buang */
  const baru={};rows.forEach(r=>{baru[r.siswa_id]=fromRow(r)});
  aqBaca().filter(b=>b&&b.row&&b.sek===SEK&&b.row.tanggal===tg).forEach(b=>{const e=baru[b.row.siswa_id];if(!e||(e.st!=='Hadir'&&e.st!=='Terlambat'))baru[b.row.siswa_id]={st:cap(b.row.status),cara:'scan',cat:'',jam:jamJkt(b.row.jam_datang),iso:b.row.jam_datang}});
  S.absen[tg]=baru;scRefresh()}
 catch(e){}finally{_segB=false}}
setInterval(scanSegarkan,120000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)scanSegarkan()});
function ringkasUbah(u){info('Perubahan status pada sesi scan','<div class="note">'+u.length+' anak sebelumnya sudah punya status, dan statusnya kini diganti otomatis berdasarkan hasil scan.</div>'+tab(['Anak','Status semula','Sekarang','Jam'],u.map(x=>`<tr><td><b>${esc(x.pan)}</b><div class="mu">${esc(x.nama)}</div></td><td>${badge(x.dari)}</td><td>${badge(x.ke)}</td><td>${esc(x.jam)}</td></tr>`).join('')))}
async function stopScan(m){
 if(!scanner)return true;const s=scanner,w0=$('#rw');
 if(m==='restart'||m==='keluar'){scanner=null;if(m==='restart'&&w0)w0.style.minHeight=w0.offsetHeight+'px';try{await s.stop();s.clear()}catch(e){}if(m==='restart')return true;resetRw();return true}
 if(_scanMenutup)return false;
 _scanMenutup=true;_scanBatal=false;scanTutupOverlay(true,'Memeriksa scan yang sedang diproses dan menyelesaikan pengiriman ke server.');
 /* kamera dijeda dulu agar tidak ada scan baru selama antrean diselesaikan */
 try{s.pause(true)}catch(e){}
 while(busy&&!_scanBatal)await new Promise(r=>setTimeout(r,80));
 const u=await scanSelesaikan();
 if(!u){try{s.resume()}catch(e){}_scanMenutup=false;scanTutupOverlay(false);return false}
 scanner=null;try{await s.stop();s.clear()}catch(e){}
 scanUbah.splice(0,u.length);resetRw();_scanMenutup=false;scanTutupOverlay(false);return true;
}
let tanyaKam=false;
async function toggleScan(){unlockAC();if(!scanner)suaraPanas();if(!scanner)return mulaiScan();if(tanyaKam)return;tanyaKam=true;const n=$('#cfn');if(n)n.textContent='Belum';
 let ya=false;try{ya=await konfirmasi('Apakah proses scan sudah selesai?',{judul:'Selesai scan?',ikon:'✅',ya:'Ya, selesai'})}finally{if(n)n.textContent='Batal';tanyaKam=false}
 if(ya&&scanner)await stopScan()}
function balikKamera(){cam=cam==='belakang'?'depan':'belakang';const l=$('#camlbl');if(l)l.textContent=cam;if(scanner){ovMuat();mulaiScan()}}
/* dariAntrean hanya true bila dipanggil USB scanner. Kamera memanggil onScan(teks, hasilDekode) sehingga parameter kedua berisi objek: harus dicek === true agar scan kamera ikut ditolak saat sesi sedang ditutup */
async function onScan(mentah,dariAntrean=false){if(_scanMenutup&&dariAntrean!==true)return;if(scanPrep&&scanPrep.aktif)return;const cr=cariKode(mentah),kode=cr.s?String(cr.s.kode_scan||'').toUpperCase():cr.k||String(mentah||'').slice(0,40);const now=Date.now();if(busy||(kode===lastKode&&now-lastAt<(usbOn?1500:4000))){if(usbOn&&!busy)usbInfo('Kartu yang sama baru saja dipindai.');return}busy=true;lastKode=kode;lastAt=now;
 try{{const h=hariIni();if(h!==TODAY){TODAY=h;liburPrompted={};okL={};try{await muatRange(TODAY,TODAY)}catch(e){peringatan('Absensi hari baru gagal dimuat',e)}}}
  const s=cr.s&&cr.s.aktif?cr.s:null;if(cr.uji)return hasil('Kartu uji terbaca, tidak dicatat sebagai absensi.',true);
  if(cr.lama)return hasil('Kartu lama sudah tidak berlaku. Gunakan kartu baru.',false);
  if(!s)return hasil(cr.s?(cr.s.pan||cr.s.nama)+' berstatus nonaktif.':(cr.k?'QR tidak dikenal: kode '+cr.k+' tidak ada di data siswa.':'QR tidak dikenal.'),false);
  if(scanKelas&&scanKelas!=='*'&&s.kelas!==scanKelas)return hasil(`${s.pan} bukan siswa kelas ${scanKelas} (kelas ${s.kelas||'-'}).`,false);
  if(!await okLib(s.kelas,TODAY))return hasil('Kelas '+(s.kelas||'-')+' libur hari ini, absensi tidak dicatat.',false);
  const iso=new Date().toISOString(),jm=jamJkt(iso),lim=(S.kelas.find(k=>k.nama===s.kelas)||{jam:'23:59'}).jam,st=jm>lim?'Terlambat':'Hadir';
  const baris={siswa_id:s.id,tanggal:TODAY,status:low(st),cara:'scan',catatan:null,jam_datang:iso,diubah:iso,diubah_oleh:me};
  /* cek ke cache absensi hari ini di HP (tanpa menunggu server) */
  const lo=A(TODAY)[s.id];let ada=lo?{st:lo.st,jam:lo.jam}:null;
  const adaAntrean=aqBaca().some(b=>b&&b.row&&b.sek===SEK&&b.row.siswa_id===s.id&&b.row.tanggal===TODAY);
  if(adaAntrean){aqKirimSegera();scLast={s,duplikat:true};return hasil(`${s.pan} sudah memiliki scan yang masih menunggu konfirmasi server.`,false,`${s.pan} masih menunggu konfirmasi`)}
  /* Cache lokal yang menyatakan Hadir/Terlambat harus diverifikasi ke server agar perubahan dari perangkat lain tidak membuat scan sah tertolak. */
  if(ada&&(ada.st==='Hadir'||ada.st==='Terlambat')){
   if(!netMati()){
    const srv=await dbq(db.from('absensi').select('siswa_id,status,cara,catatan,jam_datang').eq('siswa_id',s.id).eq('tanggal',TODAY).maybeSingle());
    if(srv){const fresh=fromRow(srv);S.absen[TODAY]=S.absen[TODAY]||{};S.absen[TODAY][s.id]=fresh;ada={st:fresh.st,jam:fresh.jam}}
    else{if(S.absen[TODAY])delete S.absen[TODAY][s.id];ada=null}
   }
   if(ada&&(ada.st==='Hadir'||ada.st==='Terlambat')){scLast={s,duplikat:true};return hasil(`${s.pan} sudah tercatat ${ada.st.toLowerCase()} jam ${ada.jam}.`,false,`${s.pan||s.nama} telah tercatat`)}
  }
  const antri=netMati();
  /* Simpan dan verifikasi antrean di HP lebih dulu. Jangan tampilkan berhasil bila penyimpanan lokal gagal. */
  if(!aqTambah(baris,s,{st,jm,lama:ada?ada.st:''}))return hasil('Antrean scan gagal disimpan di HP. Absensi belum ditandai berhasil. Periksa ruang penyimpanan perangkat, lalu coba kembali.',false,'Penyimpanan scan gagal');
  _mut++;
  (S.absen[TODAY]=S.absen[TODAY]||{})[s.id]={st,cara:'scan',cat:'',jam:jm,iso};if(ada)scanUbah.push({pan:s.pan,nama:s.nama,dari:ada.st,ke:st,jam:jm});scLast={s,st,jm};hasil(`${s.pan} ${st.toLowerCase()}, jam ${jm}.`+(ada?` (sebelumnya ${ada.st.toLowerCase()})`:'')+(antri?' Disimpan di HP, dikirim saat internet kembali.':''),true);const h=$('#hist');if(h)h.innerHTML=histHTML();scRefresh();
  aqKirimSegera()}
 catch(e){hasil('Gagal: '+(e.message||e),false)}finally{busy=false}}
