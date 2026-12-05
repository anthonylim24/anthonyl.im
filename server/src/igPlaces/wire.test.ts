import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadImage, downloadVideo } from './wire';

describe('media downloads', () => {
  const realFetch = globalThis.fetch;
  const savedTmp = process.env.TMPDIR;
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ig-wire-test-'));
    process.env.TMPDIR = root;
  });

  afterEach(async () => {
    globalThis.fetch = realFetch;
    if (savedTmp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = savedTmp;
    await rm(root, { recursive: true, force: true });
  });

  test('a download that fails leaves no directory behind', async () => {
    globalThis.fetch = (async () => new Response('expired signature', { status: 403 })) as unknown as typeof fetch;
    await expect(downloadVideo('https://cdn.example/expired.mp4')).rejects.toThrow(/403/);
    await expect(downloadImage('https://cdn.example/expired.jpg')).rejects.toThrow(/403/);
    expect(await readdir(root)).toEqual([]);
  });

  test('a download over the size cap leaves no directory behind', async () => {
    globalThis.fetch = (async () =>
      new Response('x', { headers: { 'content-length': String(500 * 1024 * 1024) } })) as unknown as typeof fetch;
    await expect(downloadVideo('https://cdn.example/huge.mp4')).rejects.toThrow(/too large/);
    expect(await readdir(root)).toEqual([]);
  });

  test('a finished download keeps its file for the bundle to read', async () => {
    globalThis.fetch = (async () => new Response('frames')) as unknown as typeof fetch;
    const path = await downloadVideo('https://cdn.example/ok.mp4');
    expect(await Bun.file(path).text()).toBe('frames');
  });
});
