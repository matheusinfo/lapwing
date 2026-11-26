/**
 * Renders the app icons in public/icons/ from public/icons/icon.svg (the
 * favicon of index.html) with headless Chrome:
 *   node scripts/make-icons.mjs        (CHROME=/path/to/chrome to pick the browser)
 * - icon-192.png, icon-512.png: the round logo on a transparent background;
 * - icon-maskable-512.png: full-bleed orange, the logo inside the 80% safe zone;
 * - apple-touch-icon.png (180): the same opaque square (iOS rounds the corners itself).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = path.join(path.dirname(new URL(import.meta.url).pathname), '../public/icons');
const CHROME = process.env.CHROME ?? 'google-chrome';
const svg = fs.readFileSync(path.join(DIR, 'icon.svg'), 'utf8');
const inner = svg.replace(/^[\s\S]*?<svg[^>]*>|<\/svg>\s*$/g, '');
const ORANGE = /fill="(#[0-9a-f]{6})"/i.exec(svg)[1];

// The 32×32 logo in a 40×40 box: the circle fills 75%, inside the 80% safe zone.
const padded = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 40 40"><rect x="-4" y="-4" width="40" height="40" fill="${ORANGE}"/>${inner}</svg>`;

const ICONS = [
  { file: 'icon-192.png', size: 192, svg },
  { file: 'icon-512.png', size: 512, svg },
  { file: 'icon-maskable-512.png', size: 512, svg: padded },
  { file: 'apple-touch-icon.png', size: 180, svg: padded },
];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lapwing-icons-'));
try {
  for (const icon of ICONS) {
    const html = path.join(tmp, `${icon.size}.html`);
    fs.writeFileSync(
      html,
      `<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>${icon.svg}`,
    );
    execFileSync(CHROME, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--default-background-color=00000000',
      `--window-size=${icon.size},${icon.size}`,
      `--screenshot=${path.join(DIR, icon.file)}`,
      `file://${html}`,
    ], { stdio: 'ignore' });
    console.log(`public/icons/${icon.file}`);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
