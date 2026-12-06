-- migration_086: แอดมินเห็นรูปสลิปที่ลูกค้าส่งมาให้ตรวจ (ตรวจสลิป)
-- เดิมระบบอ่านแค่ QR แล้วส่งข้อความไปตรวจ ไม่เคยเก็บรูป จึงไม่มีรูปให้แอดมินดู
-- ต่อไปนี้ เมื่อสลิปถูกส่งเข้า "ตรวจสลิป" แอปลูกค้าจะอัปโหลดรูปไว้ในที่เก็บส่วนตัว review-slips

alter table public.payment_reviews add column if not exists file_path text;

insert into storage.buckets (id, name, public) values ('review-slips', 'review-slips', false)
on conflict (id) do nothing;

drop policy if exists review_slips_own_insert on storage.objects;
create policy review_slips_own_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'review-slips' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists review_slips_admin_read on storage.objects;
create policy review_slips_admin_read on storage.objects for select to authenticated
  using (bucket_id = 'review-slips' and public.is_admin());

-- ลูกค้าผูกรูปกับรายการตรวจสลิปล่าสุดของตัวเอง (ที่ยังรอตรวจและยังไม่มีรูป)
create or replace function public.attach_review_slip(p_path text)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'FORBIDDEN'; end if;
  if p_path is null or split_part(p_path, '/', 1) <> auth.uid()::text then raise exception 'FORBIDDEN'; end if;
  select id into v_id from public.payment_reviews
   where user_id = auth.uid() and status = 'pending' and file_path is null
   order by created_at desc limit 1;
  if v_id is null then return; end if;
  update public.payment_reviews set file_path = p_path where id = v_id;
end $$;
revoke all on function public.attach_review_slip(text) from public, anon;
grant execute on function public.attach_review_slip(text) to authenticated;

drop function if exists public.admin_list_reviews(text);
create or replace function public.admin_list_reviews(p_status text default 'pending')
returns table (id uuid, user_id uuid, user_name text, picture_url text, thread_id uuid, created_at timestamptz,
               trans_ref text, paid_amount numeric, expected numeric[], intent_kind text, intent_tier int,
               intent_days int, status text, reject_reason text, file_path text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.assert_admin();
  return query
    select r.id, r.user_id, u.display_name, u.picture_url, st.id, r.created_at, r.trans_ref, r.paid_amount,
           r.expected, i.kind, i.tier::int, i.days, r.status, r.reject_reason, r.file_path
      from public.payment_reviews r
      join public.users u on u.id = r.user_id
      left join public.payment_intents i on i.id = r.intent_id
      left join public.support_threads st on st.user_id = r.user_id
     where p_status is null or r.status = p_status
     order by r.created_at desc
     limit 100;
end $$;
revoke all on function public.admin_list_reviews(text) from public, anon;
grant execute on function public.admin_list_reviews(text) to authenticated;
