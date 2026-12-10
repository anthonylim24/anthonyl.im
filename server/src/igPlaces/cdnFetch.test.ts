import { describe, expect, test } from 'bun:test';
import { cdnUrl, fetchFromCdn } from './cdnFetch';

function recorder(answer: (url: string) => Response) {
  const calls: Array<{ url: string; redirect?: RequestRedirect }> = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, redirect: init?.redirect });
    return answer(url);
  }) as typeof fetch;
  return { f, calls };
}

const moved = (location: string, status = 302) => new Response(null, { status, headers: { location } });

describe('cdnUrl', () => {
  test('accepts HTTPS on Instagram and Facebook CDN hosts only', () => {
    expect(cdnUrl('https://scontent-lax3-1.cdninstagram.com/v/a.mp4?x=1')).toBe('https://scontent-lax3-1.cdninstagram.com/v/a.mp4?x=1');
    expect(cdnUrl('https://video.xx.fbcdn.net/v.mp4')).toBe('https://video.xx.fbcdn.net/v.mp4');
    for (const bad of [
      'https://127.0.0.1/x',
      'https://169.254.169.254/latest/meta-data',
      'http://scontent.cdninstagram.com/a.mp4',
      'https://evilcdninstagram.com/a.mp4',
      'https://cdninstagram.com.evil.example/a.mp4',
      'https://user:pass@scontent.cdninstagram.com/a.mp4',
      'blob:https://www.instagram.com/123',
      'not a url',
      '',
      undefined,
    ]) expect(cdnUrl(bad)).toBeNull();
  });
});

describe('fetchFromCdn', () => {
  test('refuses an address off the CDN before any request is sent', async () => {
    const { f, calls } = recorder(() => new Response('secret'));
    await expect(fetchFromCdn('https://127.0.0.1/x', {}, f)).rejects.toThrow(/not Instagram's CDN/);
    await expect(fetchFromCdn('http://internal-host/admin', {}, f)).rejects.toThrow(/not Instagram's CDN/);
    expect(calls).toEqual([]);
  });

  test('never lets fetch follow a redirect on its own', async () => {
    const { f, calls } = recorder(() => new Response('ok'));
    const res = await fetchFromCdn('https://scontent.cdninstagram.com/a.mp4', {}, f);
    expect(await res.text()).toBe('ok');
    expect(calls).toEqual([{ url: 'https://scontent.cdninstagram.com/a.mp4', redirect: 'manual' }]);
  });

  test('follows a redirect that stays on the CDN', async () => {
    const { f, calls } = recorder((url) =>
      url.endsWith('/a.mp4') ? moved('/b.mp4') : new Response('video'));
    const res = await fetchFromCdn('https://scontent.cdninstagram.com/a.mp4', {}, f);
    expect(await res.text()).toBe('video');
    expect(calls.map((c) => c.url)).toEqual([
      'https://scontent.cdninstagram.com/a.mp4',
      'https://scontent.cdninstagram.com/b.mp4',
    ]);
  });

  test('refuses a redirect off the CDN without requesting it', async () => {
    for (const location of ['https://127.0.0.1/x', 'http://scontent.cdninstagram.com/a.mp4', 'https://internal-host/x']) {
      const { f, calls } = recorder(() => moved(location, 301));
      await expect(fetchFromCdn('https://scontent.cdninstagram.com/a.mp4', {}, f)).rejects.toThrow(/refused media redirect/);
      expect(calls.map((c) => c.url)).toEqual(['https://scontent.cdninstagram.com/a.mp4']);
    }
  });

  test('gives up on a redirect loop', async () => {
    const { f, calls } = recorder(() => moved('https://scontent.cdninstagram.com/a.mp4'));
    await expect(fetchFromCdn('https://scontent.cdninstagram.com/a.mp4', {}, f)).rejects.toThrow(/redirects/);
    expect(calls.length).toBe(6);
  });
});
