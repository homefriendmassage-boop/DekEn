-- migration_087: ทำให้ปุ่ม "สร้างรูปย่อให้รูปเก่า" เร็วขึ้นมาก
-- เดิมหน้าเว็บต้องไล่ list ทีละโฟลเดอร์ใน Storage (ช้าและ timeout) ตอนนี้ให้ฐานข้อมูลบอกเลยว่าไฟล์ไหนยังไม่มีรูปย่อ
-- ไม่แก้/ไม่ลบข้อมูลใด ๆ แค่เปลี่ยนฟังก์ชันอ่านรายการ

create or replace function public.admin_photo_files()
returns table (bucket text, path text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.assert_admin();
  return query
    with f as (
      select split_part(split_part(p.public_url, '/worker-public/', 2), '?', 1) as pub, p.original_path as orig from public.profile_photos p
      union all
      select split_part(split_part(d.public_url, '/worker-public/', 2), '?', 1), d.original_path from public.draft_photos d)
    select distinct x.b, x.p
      from f cross join lateral (values ('worker-public', f.pub), ('worker-originals', f.orig)) as x(b, p)
     where x.p is not null and x.p <> '' and x.p not like '%-thumb.jpg'
       and not exists (select 1 from storage.objects o
                        where o.bucket_id = x.b and o.name = regexp_replace(x.p, '\.jpg$', '-thumb.jpg'))
     order by 1, 2;
end $$;
revoke all on function public.admin_photo_files() from public, anon;
grant execute on function public.admin_photo_files() to authenticated;
