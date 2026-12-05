-- =============================================================================
-- migration_084.sql — run ONCE after migration_083.sql
-- Withdrawals: the admin can attach the transfer slip when marking a withdrawal as paid. The picture goes into the requester's
-- "แชทกับแอดมิน" room as an image message (private bucket payout-slips, folder = the requester's user id; only that user and the admins can open it).
-- admin_withdraw_pay(uuid, text) becomes admin_withdraw_pay(uuid, text, text): the 3rd argument (slip path) is optional.
-- =============================================================================

alter table public.support_messages add column if not exists file_path text;
alter table public.support_messages drop constraint if exists support_messages_kind_check;
alter table public.support_messages add constraint support_messages_kind_check check (kind in ('text', 'system', 'image'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payout-slips', 'payout-slips', false, 3145728, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "payout-slips_admin_insert" on storage.objects;
create policy "payout-slips_admin_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'payout-slips' and public.is_admin());
drop policy if exists "payout-slips_select" on storage.objects;
create policy "payout-slips_select" on storage.objects for select to authenticated
  using (bucket_id = 'payout-slips' and (public.is_admin() or (storage.foldername(name))[1] = auth.uid()::text));

drop function if exists public.admin_withdraw_pay(uuid, text);
create function public.admin_withdraw_pay(p_id uuid, p_ref text, p_slip text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare w public.withdrawals; v_thread uuid; v_slip text := nullif(btrim(coalesce(p_slip, '')), '');
begin
  perform public.assert_admin();
  if char_length(btrim(coalesce(p_ref, ''))) < 3 then raise exception 'REF_REQUIRED'; end if;
  select * into w from public.withdrawals where id = p_id for update;
  if not found or w.status <> 'pending' then raise exception 'NOT_FOUND'; end if;
  -- the slip must be a file in the requester's own folder of payout-slips
  if v_slip is not null and (v_slip not like w.user_id::text || '/%' or v_slip !~ '^[0-9a-f-]{36}/[0-9a-zA-Z_.-]{1,80}$') then raise exception 'BAD_INPUT'; end if;
  update public.withdrawals set status = 'paid', paid_ref = left(btrim(p_ref), 100), decided_by = auth.uid(), decided_at = now() where id = w.id;
  if v_slip is not null then
    insert into public.support_threads (user_id) values (w.user_id) on conflict (user_id) do nothing;
    select id into v_thread from public.support_threads where user_id = w.user_id;
    insert into public.support_messages (thread_id, sender_id, from_admin, kind, body, created_at) values
      (v_thread, auth.uid(), true, 'text', '✅ โอนเงินถอน ' || to_char(w.net, 'FM999,999,990.00') || ' บาท เรียบร้อยแล้ว · เลขอ้างอิง ' || left(btrim(p_ref), 100), clock_timestamp());
    insert into public.support_messages (thread_id, sender_id, from_admin, kind, body, file_path, created_at) values
      (v_thread, auth.uid(), true, 'image', '🧾 สลิปการโอนเงิน', v_slip, clock_timestamp());      -- not now(): both rows must keep their order
    update public.support_threads set last_message_at = now(), admin_last_read = now() where id = v_thread;
  end if;
  perform public.approval_notify('withdraw', w.user_id, 'paid', to_char(w.net, 'FM999,999,990.00'));
  return null;
end $$;
revoke all on function public.admin_withdraw_pay(uuid, text, text) from public, anon;
grant execute on function public.admin_withdraw_pay(uuid, text, text) to authenticated;
