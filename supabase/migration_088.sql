-- migration_088: จำว่าลูกค้าเข้าใช้ผ่าน LINE OA ไหนล่าสุด (night = DekEn / spa = Massage Spa) เพื่อให้การแจ้งเตือนส่งจาก OA นั้น
-- รันก่อน deploy notify-chat และ send-renewal ฉบับใหม่

alter table public.users add column if not exists last_oa text;
alter table public.users drop constraint if exists users_last_oa_check;
alter table public.users add constraint users_last_oa_check check (last_oa is null or last_oa in ('night', 'spa'));

create or replace function public.set_my_oa(p_oa text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'FORBIDDEN'; end if;
  if p_oa is null or p_oa not in ('night', 'spa') then raise exception 'BAD_OA'; end if;
  update public.users set last_oa = p_oa where id = auth.uid() and last_oa is distinct from p_oa;
end $$;
revoke all on function public.set_my_oa(text) from public, anon;
grant execute on function public.set_my_oa(text) to authenticated;
