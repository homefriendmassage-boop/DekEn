select 'file_path column' as item, exists(select 1 from information_schema.columns where table_name='payment_reviews' and column_name='file_path') as ok
union all select 'bucket review-slips', exists(select 1 from storage.buckets where id='review-slips')
union all select 'attach_review_slip', exists(select 1 from pg_proc where proname='attach_review_slip')
union all select 'policy insert', exists(select 1 from pg_policies where policyname='review_slips_own_insert')
union all select 'policy admin read', exists(select 1 from pg_policies where policyname='review_slips_admin_read');
