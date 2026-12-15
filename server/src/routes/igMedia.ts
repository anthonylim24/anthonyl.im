import { Hono } from 'hono';
import type { MediaStore } from '../igPlaces/media';

// The pictures the Instagram importer kept (igPlaces/media.ts), served from
// this origin so an <img> can load them: no token, the same as any picture
// on the site. They are small copies of public posts, named by the post's
// own shortcode. Nothing here reads the database.

const FILE = /^(\d)\.jpg$/;

export function createIgMediaRouter(deps: { read: MediaStore['read'] }) {
  const r = new Hono();

  r.get('/:shortcode/:file', async (c) => {
    const n = FILE.exec(c.req.param('file'))?.[1];
    const picture = n === undefined ? null : await deps.read(c.req.param('shortcode'), Number(n)).catch(() => null);
    if (!picture) {
      // Briefly cached: a post read again may gain the picture it lacked.
      return c.json({ error: 'not_found' }, 404, { 'Cache-Control': 'public, max-age=300' });
    }
    return new Response(picture.body, {
      status: 200,
      headers: {
        'Content-Type': picture.contentType,
        // A post read again may replace its pictures, so a day, not forever.
        'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
        'X-Content-Type-Options': 'nosniff',
        // A picture never runs anything, even one opened as a page.
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self'; sandbox",
      },
    });
  });

  return r;
}
