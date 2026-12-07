-- Mengisi absensi.diubah_oleh untuk absensi yang dicatat staf lewat WhatsApp.
-- Webhook menulis absensi lebih dulu, lalu pesan_masuk. Baris dicocokkan lewat isi catatan.
-- PENTING: bila format catatan di api/webhook.js diubah, sesuaikan juga fungsi ini.
create or replace function public.trg_tandai_pencatat_staf_wa()
returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare
  v_staf uuid;
  v_nomor text := regexp_replace(regexp_replace(coalesce(NEW.dari_nomor,''), '\D', '', 'g'), '^0', '62');
begin
  if v_nomor = '' then return NEW; end if;

  select p.id into v_staf
  from keanggotaan k join profil p on p.id = k.profil_id
  where k.sekolah_id = NEW.sekolah_id and k.aktif and p.aktif
    and k.role::text in ('guru','operator','pengelola','wakil_kepala','kepala_sekolah')
    and regexp_replace(regexp_replace(coalesce(p.no_wa,''), '\D', '', 'g'), '^0', '62') = v_nomor
  limit 1;
  if v_staf is null then return NEW; end if;

  update absensi a set diubah_oleh = v_staf
  where a.sekolah_id = NEW.sekolah_id
    and a.cara = 'whatsapp'
    and a.diubah_oleh is null
    and a.diubah >= now() - interval '5 minutes'
    and a.catatan in (
      left(NEW.isi, 200),
      left(NEW.isi, 150) || ' | sakit otomatis 3 hari sekolah',
      left('Dicatat oleh staf sekolah melalui WhatsApp: ' || NEW.isi, 200)
    );
  return NEW;
exception when others then
  -- Penanda tidak boleh menggagalkan pencatatan pesan.
  raise warning 'tandai pencatat staf WA gagal: %', sqlerrm;
  return NEW;
end;
$f$;

revoke all on function public.trg_tandai_pencatat_staf_wa() from public, anon, authenticated;

drop trigger if exists tandai_pencatat_staf_wa_trg on public.pesan_masuk;
create trigger tandai_pencatat_staf_wa_trg
after insert on public.pesan_masuk
for each row execute function public.trg_tandai_pencatat_staf_wa();
