-- An imported post's url is its canonical address, never the link as pasted:
-- the job's url is what the worker scrapes and downloads, and the post's url
-- is shown to everyone who imports it. Rows from before keep their pasted
-- link; rewrite them from dedupe_key. A share link stays a share link (its
-- token is not the post's shortcode), including one queued when share links
-- were keyed by their token. Data only and safe to rerun; apply it after the
-- server that writes canonical addresses is deployed.
begin;

set local lock_timeout = '5s';

create function pg_temp.ig_canonical_url(dedupe_key text, url text) returns text
language sql immutable as $$
  select coalesce(
    case when 'https://www.instagram.com/' || share_of_url = post_of_key
      then 'https://www.instagram.com/share/' || share_of_url end,
    share_of_key, post_of_key, dedupe_key)
  from (select
    substring(url from '(?i)^https://(?:www\.|m\.)?instagram\.com/share/((?:p|reel|reels|tv)/[A-Za-z0-9_-]+)') as share_of_url,
    'https://www.instagram.com/' || substring(dedupe_key from '^https://www\.instagram\.com/(share/(?:p|reel|reels|tv)/[A-Za-z0-9_-]+)') as share_of_key,
    'https://www.instagram.com/' || substring(dedupe_key from '^https://www\.instagram\.com/(?:[A-Za-z0-9._]+/)?((?:p|reel|reels|tv)/[A-Za-z0-9_-]+)') as post_of_key
  ) parts
$$;

update public.instagram_posts set url = pg_temp.ig_canonical_url(dedupe_key, url)
where url is distinct from pg_temp.ig_canonical_url(dedupe_key, url);

update public.instagram_jobs set url = pg_temp.ig_canonical_url(dedupe_key, url)
where url is distinct from pg_temp.ig_canonical_url(dedupe_key, url);

drop function pg_temp.ig_canonical_url(text, text);

comment on column public.instagram_posts.url is 'Canonical post or share-link address (https://www.instagram.com/[share/]{kind}/{code}), never the link as pasted.';
comment on column public.instagram_jobs.url is 'Canonical post or share-link address (https://www.instagram.com/[share/]{kind}/{code}), never the link as pasted.';

commit;
