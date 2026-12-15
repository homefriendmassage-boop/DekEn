-- migration_090: ลูกค้าเห็นเลขสมาชิกน้อง (provider_no) บนการ์ด/หน้ารายละเอียด เพื่อใช้อ้างอิงกับแอดมิน
-- คืนเฉพาะเลข (ไม่ใช่ข้อมูลส่วนตัว) ของน้องที่ยังมีโปรไฟล์อยู่ และจำกัดครั้งละไม่เกิน 200 คน
create or replace function public.worker_numbers(p_ids uuid[])
returns table (user_id uuid, provider_no int)
language sql stable security definer set search_path = public as $$
  select u.id, u.provider_no
    from public.users u
    join public.workers w on w.user_id = u.id and w.deleted_at is null
   where u.id = any ((p_ids)[1:200]) and u.provider_no is not null
$$;
revoke all on function public.worker_numbers(uuid[]) from public, anon;
grant execute on function public.worker_numbers(uuid[]) to authenticated;
