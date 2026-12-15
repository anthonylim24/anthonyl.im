import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { securityHeaders } from '../securityHeaders';
import { createIgMediaRouter } from './igMedia';

const app = (read: Parameters<typeof createIgMediaRouter>[0]['read']) =>
  new Hono().route('/api/ig-media', createIgMediaRouter({ read }));

describe('GET /api/ig-media/:shortcode/:n.jpg', () => {
  test('serves a kept picture, cacheable, with its type pinned', async () => {
    const asked: Array<[string, number]> = [];
    const res = await app(async (shortcode, n) => {
      asked.push([shortcode, n]);
      return { body: new Response('JPEG').body, contentType: 'image/jpeg' };
    }).request('/api/ig-media/ABCD/2.jpg');
    expect(res.status).toBe(200);
    expect(asked).toEqual([['ABCD', 2]]);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('cache-control')).toContain('max-age=86400');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await res.text()).toBe('JPEG');
  });

  test('404 for a picture that is not kept, a bad name, or storage that is down', async () => {
    expect((await app(async () => null).request('/api/ig-media/ABCD/0.jpg')).status).toBe(404);
    let called = false;
    const res = await app(async () => { called = true; return null; }).request('/api/ig-media/ABCD/cover.png');
    expect(res.status).toBe(404);
    expect(called).toBe(false);
    expect((await app(async () => { throw new Error('down'); }).request('/api/ig-media/ABCD/0.jpg')).status).toBe(404);
  });

  test('a picture opened as a page runs nothing: its own CSP survives the site-wide one', async () => {
    const site = new Hono();
    site.use('*', ...securityHeaders);
    site.route('/api/ig-media', createIgMediaRouter({ read: async () => ({ body: new Response('JPEG').body, contentType: 'image/jpeg' }) }));
    site.get('/', (c) => c.text('page'));
    const csp = (await site.request('/api/ig-media/ABCD/0.jpg')).headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain('sandbox');
    expect(csp).toContain("frame-ancestors 'self'");
    expect((await site.request('/')).headers.get('content-security-policy')).toBe("frame-ancestors 'self'");
  });
});
