import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { listFiles, writeServiceWorker } from '../scripts/sw-plugin';
import { SHARE_PATH } from '../src/pwa/sw-core';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SW_ENTRY = path.join(ROOT, 'src/pwa/sw.ts');

/** Reads `self.__LAPWING_SW__` from a generated sw.js. */
function swConfig(dir: string): { build: string; precache: string[]; code: string } {
  const code = fs.readFileSync(path.join(dir, 'sw.js'), 'utf8');
  const m = /self\.__LAPWING_SW__=(\{.*?\});\n/.exec(code);
  if (!m) throw new Error('no config in sw.js');
  return { ...JSON.parse(m[1]), code };
}

describe('service worker plugin', () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

  function fakeBuild(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapwing-sw-'));
    dirs.push(dir);
    const files: Record<string, string> = {
      'index.html': '<script type="module" src="/assets/index-a1.js"></script><link rel="stylesheet" href="/assets/index-b2.css">',
      'assets/index-a1.js': 'console.log(1)',
      'assets/index-b2.css': 'body{}',
      'assets/today-c3.js': 'export {}',
      'assets/maplibre-gl-worker-d4.mjs': 'self.x=1',
      'manifest.webmanifest': '{}',
      'icons/icon-192.png': 'png',
    };
    for (const [name, body] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      fs.writeFileSync(path.join(dir, name), body);
    }
    return dir;
  }

  it('precaches every file of the build output, as one classic script', async () => {
    const dir = fakeBuild();
    const { build, precache } = await writeServiceWorker(dir, SW_ENTRY);
    const sw = swConfig(dir);
    expect(sw.build).toBe(build);
    expect(sw.precache).toEqual(precache);
    expect([...precache].sort()).toEqual(listFiles(dir).filter((f) => f !== 'sw.js').sort());
    expect(precache).toContain('assets/maplibre-gl-worker-d4.mjs');
    expect(precache).toContain('icons/icon-192.png');
    // No module syntax: registered as a classic worker, which every browser supports.
    expect(sw.code).not.toMatch(/^\s*(import|export)\s/m);
    expect(sw.code).toContain('addEventListener(`fetch`');
  }, 20_000);

  it('gives the same build id to the same files, and a new one when a file changes', async () => {
    const dir = fakeBuild();
    const first = await writeServiceWorker(dir, SW_ENTRY);
    expect((await writeServiceWorker(dir, SW_ENTRY)).build).toBe(first.build);
    fs.writeFileSync(path.join(dir, 'index.html'), '<script type="module" src="/assets/index-a1.js"></script><!-- new -->');
    expect((await writeServiceWorker(dir, SW_ENTRY)).build).not.toBe(first.build);
  }, 20_000);
});

describe('manifest and icons', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/manifest.webmanifest'), 'utf8'));
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

  /** Width and height of a PNG (IHDR). */
  function pngSize(file: string): [number, number] {
    const b = fs.readFileSync(path.join(ROOT, 'public', file));
    expect(b.subarray(1, 4).toString('latin1')).toBe('PNG');
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  }

  it('describes an installable app, with every URL relative to the base', () => {
    expect(manifest).toMatchObject({ name: 'Lapwing', short_name: 'Lapwing', display: 'standalone', start_url: './#/today', scope: './' });
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
    const urls = [
      manifest.start_url,
      manifest.scope,
      manifest.share_target.action,
      ...manifest.file_handlers.map((h: { action: string }) => h.action),
      ...manifest.icons.map((i: { src: string }) => i.src),
    ];
    for (const url of urls) expect(url).not.toMatch(/^(\/|[a-z]+:)/);
  });

  it('has PNG icons of the declared sizes, a maskable one and the SVG', () => {
    for (const icon of manifest.icons as { src: string; sizes: string; type: string; purpose: string }[]) {
      expect(fs.existsSync(path.join(ROOT, 'public', icon.src))).toBe(true);
      if (icon.type === 'image/png') expect(pngSize(icon.src).join('x')).toBe(icon.sizes);
    }
    const purposes = manifest.icons.map((i: { sizes: string; purpose: string }) => `${i.sizes} ${i.purpose}`);
    expect(purposes).toEqual(expect.arrayContaining(['192x192 any', '512x512 any', '512x512 maskable', 'any any']));
    expect(pngSize('icons/apple-touch-icon.png')).toEqual([180, 180]);
  });

  it('receives activity files from the share sheet', () => {
    const share = manifest.share_target;
    expect(share).toMatchObject({ action: `./${SHARE_PATH}`, method: 'POST', enctype: 'multipart/form-data' });
    expect(share.params.files[0].name).toBe('files');
    expect(share.params.files[0].accept).toEqual(
      expect.arrayContaining([
        '.gpx', '.fit', '.tcx', '.zip', '.gz',
        'application/octet-stream', 'application/gpx+xml', 'application/vnd.ant.fit', 'application/zip', 'application/gzip',
      ]),
    );
  });

  it('is linked from index.html with the apple touch icon', () => {
    // Fetched with cookies: behind a login proxy a cookieless request gets the login page.
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials" />');
    expect(html).toContain('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />');
  });
});
