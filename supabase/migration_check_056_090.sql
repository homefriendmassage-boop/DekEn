select 'worker_numbers' as item, exists(select 1 from pg_proc where proname='worker_numbers') as ok;
