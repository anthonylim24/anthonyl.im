-- Every import of a post writes its one instagram_posts row. A column the
-- import did not produce (no transcript, no on-screen text, no pictures kept)
-- keeps its stored value while the row holds this same post, and is cleared
-- when the row held another one. The decision is made against the row being
-- updated, inside the upsert, so two imports of one post cannot each act on a
-- shortcode the other has already changed. Apply before deploying the server
-- that calls it; until then the server falls back to a plain upsert.
begin;

set local lock_timeout = '5s';

create or replace function public.ig_upsert_post(
  p_dedupe_key text, p_url text, p_shortcode text, p_owner_username text,
  p_caption text, p_transcript text, p_ocr_text text, p_media_urls jsonb,
  p_location_tag jsonb, p_raw jsonb, p_source text, p_media jsonb
) returns bigint
language sql security definer set search_path = '' as $$
  insert into public.instagram_posts as p (
    dedupe_key, url, shortcode, owner_username, caption, transcript, ocr_text,
    media_urls, location_tag, raw, source, fetched_at, media
  ) values (
    p_dedupe_key, p_url, p_shortcode, p_owner_username, p_caption, p_transcript, p_ocr_text,
    coalesce(p_media_urls, '[]'::jsonb), p_location_tag, p_raw, p_source, now(),
    coalesce(p_media, '[]'::jsonb)
  )
  on conflict (dedupe_key) do update set
    url = excluded.url,
    shortcode = excluded.shortcode,
    caption = excluded.caption,
    media_urls = excluded.media_urls,
    raw = excluded.raw,
    source = excluded.source,
    fetched_at = excluded.fetched_at,
    owner_username = case when p_owner_username is not null then p_owner_username
      when p.shortcode is not distinct from excluded.shortcode then p.owner_username end,
    transcript = case when p_transcript is not null then p_transcript
      when p.shortcode is not distinct from excluded.shortcode then p.transcript end,
    ocr_text = case when p_ocr_text is not null then p_ocr_text
      when p.shortcode is not distinct from excluded.shortcode then p.ocr_text end,
    location_tag = case when p_location_tag is not null then p_location_tag
      when p.shortcode is not distinct from excluded.shortcode then p.location_tag end,
    media = case when p_media is not null then p_media
      when p.shortcode is not distinct from excluded.shortcode then p.media
      else '[]'::jsonb end
  returning id
$$;

revoke execute on function public.ig_upsert_post(text, text, text, text, text, text, text, jsonb, jsonb, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.ig_upsert_post(text, text, text, text, text, text, text, jsonb, jsonb, jsonb, text, jsonb) to service_role;

commit;
