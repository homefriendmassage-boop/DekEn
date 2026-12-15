select 'users.provider_no' as item, exists(select 1 from information_schema.columns where table_schema='public' and table_name='users' and column_name='provider_no') as ok
union all select 'admin_list_applications(text,text)', exists(select 1 from pg_proc where proname='admin_list_applications' and pronargs=2)
union all select 'ทุกคนที่เคยสมัครมีเลขแล้ว', not exists(select 1 from public.users u where u.provider_no is null and exists(select 1 from public.worker_applications a where a.user_id=u.id));
