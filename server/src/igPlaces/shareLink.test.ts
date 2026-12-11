import { describe, expect, mock, test } from 'bun:test';
import { createShareLinkResolver } from './shareLink';
import { NonRetryableError, RetryableError } from './types';

const SHARE = 'https://www.instagram.com/share/reel/BARSSL4rTu';

function answering(...responses: Array<() => Response>) {
  const asked: Array<{ url: string; init?: RequestInit }> = [];
  const f = mock(async (url: string, init?: RequestInit) => {
    asked.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    return next();
  });
  return { asked, resolve: createShareLinkResolver({ fetch: f as unknown as typeof fetch }) };
}
const redirect = (location: string, status = 302) => () => new Response(null, { status, headers: { location } });
const page = (html: string, status = 200) => () => new Response(html, { status });

describe('share link resolver', () => {
  test("follows Instagram's redirect to the post, asking Instagram only, without following redirects blindly", async () => {
    const { asked, resolve } = answering(redirect('https://www.instagram.com/reel/DHbVbT4Jx0c/?igsh=QkFKUkhIdkMzMA%3D%3D'));
    expect(await resolve('https://m.instagram.com/share/reel/BARSSL4rTu/?igsh=x')).toBe('https://www.instagram.com/reel/DHbVbT4Jx0c');
    expect(asked.map((a) => a.url)).toEqual([SHARE]);
    expect(asked[0]!.init?.redirect).toBe('manual');
  });

  test('follows a share link to another share link, and a login wall to its next post', async () => {
    const { asked, resolve } = answering(
      redirect('/share/reel/BBBBBBBB/'),
      redirect('https://www.instagram.com/accounts/login/?next=%2Freel%2FDHbVbT4Jx0c%2F'),
    );
    expect(await resolve(SHARE)).toBe('https://www.instagram.com/reel/DHbVbT4Jx0c');
    expect(asked.map((a) => a.url)).toEqual([SHARE, 'https://www.instagram.com/share/reel/BBBBBBBB/']);
  });

  test('asks for the next share link exactly as Instagram named it, slash and query kept', async () => {
    const { asked, resolve } = answering(
      redirect('/share/reel/BARSSL4rTu/'),
      redirect('/share/reel/BARSSL4rTu/?igsh=abc'),
      redirect('https://www.instagram.com/reel/DHbVbT4Jx0c/'),
    );
    expect(await resolve(SHARE)).toBe('https://www.instagram.com/reel/DHbVbT4Jx0c');
    expect(asked.map((a) => a.url)).toEqual([SHARE, `${SHARE}/`, `${SHARE}/?igsh=abc`]);
  });

  test("reads a page's canonical post link", async () => {
    const { resolve } = answering(page('<html><head><link rel="canonical" href="https://www.instagram.com/reel/DHbVbT4Jx0c/"></head></html>'));
    expect(await resolve(SHARE)).toBe('https://www.instagram.com/reel/DHbVbT4Jx0c');
  });

  test('anything that is not an Instagram post fails, and nothing off Instagram is ever asked', async () => {
    for (const answer of [
      redirect('https://evil.example/reel/DHbVbT4Jx0c'),
      redirect('http://www.instagram.com/reel/DHbVbT4Jx0c'),
      redirect('https://www.instagram.com/someone/'),
      redirect('https://www.instagram.com/accounts/login/?next=https%3A%2F%2Fevil.example%2Freel%2FX'),
      redirect('https://evil.example/accounts/login/?next=%2Freel%2FDHbVbT4Jx0c%2F'),
      redirect('https://instagram.com.evil.example/accounts/login/?next=%2Freel%2FDHbVbT4Jx0c%2F'),
      redirect('http://www.instagram.com/accounts/login/?next=%2Freel%2FDHbVbT4Jx0c%2F'),
      page('<link rel="canonical" href="https://evil.example/accounts/login/?next=%2Freel%2FDHbVbT4Jx0c%2F">'),
      page('<html><title>Instagram</title></html>'),
      page('<link rel="canonical" href="https://evil.example/reel/X">'),
      page('', 404),
    ]) {
      const { asked, resolve } = answering(answer);
      await expect(resolve(SHARE)).rejects.toBeInstanceOf(NonRetryableError);
      expect(asked.map((a) => a.url)).toEqual([SHARE]);
    }
    const loop = answering(...Array.from({ length: 10 }, () => redirect(SHARE)));
    await expect(loop.resolve(SHARE)).rejects.toThrow(/too many/);
    expect(new Set(loop.asked.map((a) => a.url))).toEqual(new Set([SHARE]));
  });

  test('a busy or unreachable Instagram is worth another try', async () => {
    for (const answer of [page('', 429), page('', 503), () => { throw new Error('ECONNRESET'); }]) {
      await expect(answering(answer).resolve(SHARE)).rejects.toBeInstanceOf(RetryableError);
    }
  });

  test('refuses an address that is not a share link', async () => {
    const { asked, resolve } = answering();
    await expect(resolve('https://www.instagram.com/reel/DHbVbT4Jx0c')).rejects.toBeInstanceOf(NonRetryableError);
    expect(asked).toEqual([]);
  });
});
