select 'users.last_oa' as item, exists(select 1 from information_schema.columns where table_schema='public' and table_name='users' and column_name='last_oa') as ok
union all select 'set_my_oa', exists(select 1 from pg_proc where proname='set_my_oa');
