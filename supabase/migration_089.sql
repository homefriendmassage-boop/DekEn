-- migration_089: เลขสมาชิกน้อง (provider_no) + ค้นหาใบสมัครด้วยชื่อ/เลข/เบอร์/LINE ID
-- รันครั้งเดียว ไม่ลบ/แก้ข้อมูลเดิม แค่เพิ่มคอลัมน์ใหม่ + เลขเรียงตามวันที่สมัครครั้งแรก

create sequence if not exists public.provider_no_seq;
alter table public.users add column if not exists provider_no int;
create unique index if not exists users_provider_no_key on public.users (provider_no) where provider_no is not null;

-- เลขของน้องที่มีอยู่แล้ว: เรียงตามวันที่สมัคร/สร้างโปรไฟล์ครั้งแรก
do $$
declare r record;
begin
  for r in
    select u.id
      from public.users u
     where u.provider_no is null
       and (exists (select 1 from public.worker_applications a where a.user_id = u.id)
            or exists (select 1 from public.workers w where w.user_id = u.id))
     order by least(
       coalesce((select min(a.created_at) from public.worker_applications a where a.user_id = u.id), 'infinity'::timestamptz),
       coalesce((select min(w.created_at) from public.workers w where w.user_id = u.id), 'infinity'::timestamptz)), u.id
  loop
    update public.users set provider_no = nextval('public.provider_no_seq') where id = r.id;
  end loop;
end $$;

-- คนใหม่: ได้เลขทันทีที่ส่งใบสมัคร หรือมีโปรไฟล์ (เช่น แบบร่างที่น้องกดรับ)
create or replace function public.trg_assign_provider_no()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.users set provider_no = nextval('public.provider_no_seq') where id = new.user_id and provider_no is null;
  return new;
end $$;
drop trigger if exists worker_applications_provider_no on public.worker_applications;
create trigger worker_applications_provider_no after insert on public.worker_applications for each row execute function public.trg_assign_provider_no();
drop trigger if exists workers_provider_no on public.workers;
create trigger workers_provider_no after insert on public.workers for each row execute function public.trg_assign_provider_no();

-- น้องดูเลขของตัวเอง
create or replace function public.my_provider_no()
returns int language sql stable security definer set search_path = public as $$
  select provider_no from public.users where id = auth.uid()
$$;
revoke all on function public.my_provider_no() from public, anon;
grant execute on function public.my_provider_no() to authenticated;

-- รายการใบสมัครสำหรับแอดมิน: เพิ่มเลขสมาชิก + ค้นหา (ชื่อ / เลข / เบอร์ / LINE ID) ข้ามทุกสถานะ
drop function if exists public.admin_list_applications(text);
drop function if exists public.admin_list_applications(text, text);
create function public.admin_list_applications(p_status text default 'pending', p_q text default null)
returns table (id uuid, user_id uuid, user_name text, display_name text, categories text[], price numeric,
               province text, district text, nearby text, phone text, line_id text, note text,
               profile_image text, original_path text, status text, reject_reason text, created_at timestamptz,
               agency_name text, agency_status text,
               gender text, age int, height_cm int, weight_kg int, measurements text, tags text[], about text,
               price_options jsonb, loc_verified boolean,
               age_check_status text, age_verified_method text, age_check_note text, age_id_path text, age_selfie_path text, photos jsonb,
               start_rate text, grp text, service_mode text, provider_no int)
language plpgsql stable security definer set search_path = public as $$
declare v_q text := nullif(btrim(coalesce(p_q, '')), '');
begin
  perform public.assert_admin();
  return query
    select a.id, a.user_id, u.display_name, a.display_name, a.categories, a.price,
           a.province, a.district, a.nearby, a.phone, a.line_id, a.note,
           a.profile_image, a.original_path, a.status, a.reject_reason, a.created_at,
           ag.name, a.agency_status,
           a.gender, a.age::int, a.height_cm::int, a.weight_kg::int, a.measurements, a.tags, a.about,
           a.price_options, a.loc_verified_at is not null,
           a.age_check_status, a.age_verified_method, a.age_check_note, a.age_id_path, a.age_selfie_path,
           coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'public_url', p.public_url, 'original_path', p.original_path) order by p.sort_no)
                       from public.profile_photos p where p.user_id = a.user_id and p.state = 'application'), '[]'::jsonb),
           a.start_rate, a.grp, a.service_mode, u.provider_no
      from public.worker_applications a join public.users u on u.id = a.user_id
      left join public.agencies ag on ag.user_id = a.agency_id
     where case when v_q is null then (p_status is null or a.status = p_status)
                else (a.display_name ilike '%' || v_q || '%' or u.display_name ilike '%' || v_q || '%'
                      or a.phone ilike '%' || v_q || '%' or a.line_id ilike '%' || v_q || '%'
                      or (v_q ~ '^#?[0-9]{1,9}$' and u.provider_no = replace(v_q, '#', '')::int)) end
     order by a.created_at desc
     limit case when v_q is null then 100 else 200 end;
end $$;
revoke all on function public.admin_list_applications(text, text) from public, anon;
grant execute on function public.admin_list_applications(text, text) to authenticated;
