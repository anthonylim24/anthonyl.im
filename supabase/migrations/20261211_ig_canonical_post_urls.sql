-- An imported post's url is its canonical address, never the link as pasted:
-- the job's url is what the worker scrapes and downloads, and the post's url
-- is shown to everyone who imports it. Rows from before keep their pasted
-- link; rewrite them from dedupe_key. Data only and safe to rerun; apply it
-- after the server that writes canonical addresses is deployed.
begin;

set local lock_timeout = '5s';

with canonical as (
  select id, coalesce('https://www.instagram.com/' || substring(dedupe_key from
    '^https://www\.instagram\.com/(?:[A-Za-z0-9._]+/)?((?:p|reel|reels|tv)/[A-Za-z0-9_-]+)'), dedupe_key) as url
  from public.instagram_posts
)
update public.instagram_posts p set url = c.url
from canonical c where p.id = c.id and p.url is distinct from c.url;

with canonical as (
  select id, coalesce('https://www.instagram.com/' || substring(dedupe_key from
    '^https://www\.instagram\.com/(?:[A-Za-z0-9._]+/)?((?:p|reel|reels|tv)/[A-Za-z0-9_-]+)'), dedupe_key) as url
  from public.instagram_jobs
)
update public.instagram_jobs j set url = c.url
from canonical c where j.id = c.id and j.url is distinct from c.url;

comment on column public.instagram_posts.url is 'Canonical post address (https://www.instagram.com/{kind}/{shortcode}), never the link as pasted.';
comment on column public.instagram_jobs.url is 'Canonical post address (https://www.instagram.com/{kind}/{shortcode}), never the link as pasted.';

commit;
