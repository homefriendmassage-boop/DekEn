-- =============================================================================
-- migration_085.sql — run ONCE after migration_084.sql
-- Egress round 2: lets the admin create the thumbnails of the OLD pictures from the back office (admin -> ตรวจรูปตัวอย่าง -> "สร้างรูปย่อ"):
--   * admin_photo_files(): every picture file the app knows (bucket + path), used to find the pictures that have no thumbnail yet
--   * the admin may also write into worker-originals (the thumbnail of a private original is stored next to it)
-- Nothing is deleted or changed: only NEW files "<name>-thumb.jpg" are added.
-- =============================================================================

drop policy if exists "worker-originals_admin_insert" on storage.objects;
create policy "worker-originals_admin_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'worker-originals' and public.is_admin());

create or replace function public.admin_photo_files()
returns table (bucket text, path text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.assert_admin();
  return query
    with f as (
      select split_part(split_part(p.public_url, '/worker-public/', 2), '?', 1) as pub, p.original_path as orig from public.profile_photos p
      union all
      select split_part(split_part(d.public_url, '/worker-public/', 2), '?', 1), d.original_path from public.draft_photos d)
    select distinct x.b, x.p
      from f cross join lateral (values ('worker-public', f.pub), ('worker-originals', f.orig)) as x(b, p)
     where x.p is not null and x.p <> '' and x.p not like '%-thumb.jpg'
     order by 1, 2;
end $$;
revoke all on function public.admin_photo_files() from public, anon;
grant execute on function public.admin_photo_files() to authenticated;
