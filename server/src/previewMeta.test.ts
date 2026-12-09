import { test, expect } from 'bun:test';
import { existsSync } from 'fs';
import { resolve } from 'path';

// Link previews: every app's shell carries its own title + 1200×630 card.
// "/" regressed once because serveStatic answered it with the raw
// dist/index.html. Needs a built frontend: skipped when dist is absent, except
// where REQUIRE_FRONTEND_DIST is set (CI's build job, right after the build).
const built = existsSync(resolve(import.meta.dir, '../../frontend/dist/index.html'));
if (!built && process.env.REQUIRE_FRONTEND_DIST) throw new Error('frontend/dist/index.html is missing: run `bun run build` in frontend/ first');

test.skipIf(!built)('each app shell gets its own preview metadata', async () => {
  process.env.IG_WORKER_ENABLED ||= 'false';
  process.env.TRIPS_REVIEW_WORKER ||= 'false';
  const app = (await import('../app')).default;
  const cases: [string, string, string][] = [
    ['/lab', 'anthonyl.im — Applied intelligence lab', 'og-landing'],
    ['/littlebite', 'Little Bite: your meals, cut into stickers', 'og-littlebite'],
    ['/', 'Lim — Ask Anthony Lim&#39;s AI', 'og-chatbot'],
    ['/breathwork', 'BreathFlow — Guided breathing with a watercolour cat', 'og-breathwork'],
    ['/breathwork/progress', 'Progress · BreathFlow', 'og-breathwork'],
    ['/trips', 'Trips — Plan trips on a map', 'og-trips'],
    ['/trips/tokyo-2026/day/1', 'Trips — Plan trips on a map', 'og-trips'],
  ];
  for (const [path, title, card] of cases) {
    const res = await app.fetch(new Request(`http://localhost${path}`));
    const html = await res.text();
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(html).toContain(`<title>${title}</title>`);
    expect(html).toContain(`/${card}.jpg?v=`);
    expect(html.match(/<title>/g)?.length).toBe(1);
  }
});

test.skipIf(!built)('home and legal pages are plain HTML, and both homes link the policy', async () => {
  process.env.IG_WORKER_ENABLED ||= 'false';
  process.env.TRIPS_REVIEW_WORKER ||= 'false';
  const app = (await import('../app')).default;
  for (const [path, title] of [
    ['/home', 'anthonyl.im · Anthony Lim'],
    ['/privacy', 'Privacy Policy · anthonyl.im'],
    ['/terms', 'Terms of Service · anthonyl.im'],
  ]) {
    const res = await app.fetch(new Request(`http://localhost${path}`));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain(`<title>${title}</title>`);
    expect(html).not.toContain('id="root"');
  }
  const home = await (await app.fetch(new Request('http://localhost/'))).text();
  expect(home).toContain('id="root"');
  expect(home).toContain('href="/privacy"');
  const staticHome = await (await app.fetch(new Request('http://localhost/home'))).text();
  expect(staticHome).toContain('href="/privacy"');
  const old = await app.fetch(new Request('http://localhost/chatbot'));
  expect(old.status).toBe(301);
  expect(old.headers.get('location')).toBe('/');
});

test.skipIf(!built)('a missing hashed asset is a 404, not the SPA shell', async () => {
  process.env.IG_WORKER_ENABLED ||= 'false';
  process.env.TRIPS_REVIEW_WORKER ||= 'false';
  const app = (await import('../app')).default;
  const res = await app.fetch(new Request('http://localhost/assets/photoreal-GONE1234.js'));
  expect(res.status).toBe(404);
  expect(res.headers.get('content-type')).not.toContain('text/html');
  expect(res.headers.get('cache-control')).toContain('no-store');
});
