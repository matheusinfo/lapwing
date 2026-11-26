import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addLaunchedFiles, isShareLaunch, onLaunchedFiles, storeSharedFiles, takeSharedFiles } from '../src/pwa/shared-files';
import { cacheNames } from '../src/pwa/sw-core';

const key = (req: RequestInfo | URL) => (typeof req === 'string' ? req : req instanceof URL ? req.href : req.url);

/** Just enough of the Cache API, in memory. */
class FakeCache {
  entries = new Map<string, Response>();
  async put(req: RequestInfo | URL, res: Response) {
    this.entries.set(key(req), res);
  }
  async match(req: RequestInfo | URL) {
    return this.entries.get(key(req))?.clone();
  }
  async keys() {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
  async delete(req: RequestInfo | URL) {
    return this.entries.delete(key(req));
  }
}
class FakeCacheStorage {
  stores = new Map<string, FakeCache>();
  async open(name: string) {
    if (!this.stores.has(name)) this.stores.set(name, new FakeCache());
    return this.stores.get(name)!;
  }
  async has(name: string) {
    return this.stores.has(name);
  }
}

const SCOPE = 'https://run.example/lapwing/';
let storage: FakeCacheStorage;

beforeEach(() => {
  storage = new FakeCacheStorage();
  vi.stubGlobal('caches', storage);
});
afterEach(() => vi.unstubAllGlobals());

describe('shared files', () => {
  it('keeps shared files until the page takes them, then forgets them', async () => {
    const fit = new File([new Uint8Array([14, 16, 0, 0])], 'Morning Run.fit', { type: 'application/vnd.ant.fit', lastModified: 1_700_000_000_000 });
    const odd = new File(['<gpx/>'], 'atividade çã 1', { type: '' });
    await storeSharedFiles([fit, odd], SCOPE);
    expect(storage.stores.get(cacheNames(SCOPE).shared)!.entries.size).toBe(2);

    const pending = await takeSharedFiles(SCOPE);
    expect(pending.files.map((f) => [f.name, f.type, f.size])).toEqual([
      ['Morning Run.fit', 'application/vnd.ant.fit', 4],
      ['atividade çã 1', 'application/octet-stream', 6],
    ]);
    expect(pending.files[0].lastModified).toBe(1_700_000_000_000);
    expect(new Uint8Array(await pending.files[0].arrayBuffer())).toEqual(new Uint8Array([14, 16, 0, 0]));
    expect(await pending.files[1].text()).toBe('<gpx/>');

    await pending.clear();
    expect((await takeSharedFiles(SCOPE)).files).toEqual([]);
  });

  it('keeps each copy of the app on one domain apart', async () => {
    await storeSharedFiles([new File(['x'], 'a.gpx')], SCOPE);
    expect((await takeSharedFiles('https://run.example/')).files).toEqual([]);
  });

  it('works without the Cache API (plain http) and without a share', async () => {
    expect((await takeSharedFiles(SCOPE)).files).toEqual([]);
    vi.stubGlobal('caches', undefined);
    expect((await takeSharedFiles(SCOPE)).files).toEqual([]);
  });

  it('hands files opened with the app to the open Analysis screen first', async () => {
    const seen = vi.fn();
    const stop = onLaunchedFiles(seen);
    addLaunchedFiles([new File(['x'], 'opened.tcx')]);
    expect(seen).toHaveBeenCalledTimes(1);
    stop();
    await storeSharedFiles([new File(['y'], 'shared.gpx')], SCOPE);
    expect((await takeSharedFiles(SCOPE)).files.map((f) => f.name)).toEqual(['opened.tcx', 'shared.gpx']);
  });

  it('recognises the address the share target sends to', () => {
    expect(isShareLaunch('#/activity?shared=1')).toBe(true);
    expect(isShareLaunch('#/activity?shared=0')).toBe(true);
    expect(isShareLaunch('#/activity')).toBe(false);
    expect(isShareLaunch('')).toBe(false);
  });
});
