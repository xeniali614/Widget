insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'couple-photos',
  'couple-photos',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic']
);

create policy "Pair members can view shared photos"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'couple-photos'
    and array_length(storage.foldername(name), 1) = 2
    and exists (
      select 1
      from public.couple_members member
      where member.couple_id::text = (storage.foldername(name))[1]
        and member.user_id = (select auth.uid())
    )
  );

create policy "Pair members can upload their own shared photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'couple-photos'
    and array_length(storage.foldername(name), 1) = 2
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and exists (
      select 1
      from public.couple_members member
      where member.couple_id::text = (storage.foldername(name))[1]
        and member.user_id = (select auth.uid())
    )
  );

create policy "Users can delete their own shared photos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'couple-photos'
    and array_length(storage.foldername(name), 1) = 2
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and exists (
      select 1
      from public.couple_members member
      where member.couple_id::text = (storage.foldername(name))[1]
        and member.user_id = (select auth.uid())
    )
  );