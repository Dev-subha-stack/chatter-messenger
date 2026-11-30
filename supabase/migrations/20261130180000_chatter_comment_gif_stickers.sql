-- Chatter: support animated GIF attachments in threaded post comments.
alter table public.post_comments
  add column if not exists media_path text,
  add column if not exists media_type text,
  add column if not exists media_name text,
  add column if not exists media_size bigint;

alter table public.post_comments drop constraint if exists post_comments_content_check;
alter table public.post_comments
  add constraint post_comments_content_check
  check (char_length(content) between 0 and 1000);

alter table public.post_comments drop constraint if exists post_comments_content_or_media_check;
alter table public.post_comments
  add constraint post_comments_content_or_media_check
  check (char_length(content) > 0 or media_path is not null);

-- post-media is private. Let signed-in members read files referenced by comments,
-- while retaining ownership checks for uploads and deletes.
drop policy if exists "Members can read media attached to posts" on storage.objects;
drop policy if exists "Members can read media attached to posts and comments" on storage.objects;
create policy "Members can read media attached to posts and comments"
on storage.objects for select to authenticated
using (
  bucket_id = 'post-media'
  and (
    exists (select 1 from public.posts p where p.media_path = storage.objects.name)
    or exists (select 1 from public.post_comments c where c.media_path = storage.objects.name)
  )
);

drop policy if exists "Post authors can delete their own media" on storage.objects;
create policy "Post authors can delete their own media"
on storage.objects for delete to authenticated
using (
  bucket_id = 'post-media'
  and (
    exists (
      select 1 from public.posts p
      where p.media_path = storage.objects.name
        and p.author_id = (select auth.uid())
    )
    or exists (
      select 1 from public.post_comments c
      where c.media_path = storage.objects.name
        and c.user_id = (select auth.uid())
    )
    -- Also allow cleanup of a comment GIF if inserting the comment row fails.
    or (
      (storage.foldername(name))[1] = (select auth.uid())::text
      and (storage.foldername(name))[2] = 'comments'
    )
  )
);
