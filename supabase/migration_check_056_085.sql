-- ตรวจ migration_085: ทุกบรรทัดควรเป็น true
select 'admin_photo_files' as item, exists(select 1 from pg_proc where proname='admin_photo_files') as ok
union all
select 'policy worker-originals_admin_insert', exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='worker-originals_admin_insert');
