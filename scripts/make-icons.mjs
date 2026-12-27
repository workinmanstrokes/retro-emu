// Draws the app icon as SVG and renders the PNGs with the local browser. Run: node scripts/make-icons.mjs
// Outputs public/icons/icon.svg, icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png (180).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
const EDGE = process.env.CI ? undefined : 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

// 512-unit artwork: a controller, centred. `scale` shrinks it into the maskable safe zone (inner 80%).
function svg({ maskable }) {
  const bg = maskable
    ? '<rect width="512" height="512" fill="url(#g)"/>'
    : '<rect width="512" height="512" rx="112" fill="url(#g)"/>';
  const s = maskable ? 0.74 : 0.92;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#262636"/><stop offset="1" stop-color="#0d0d12"/></linearGradient>
    <linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f4fb"/><stop offset="1" stop-color="#bfbfd2"/></linearGradient>
  </defs>
  ${bg}
  <g transform="translate(256 256) scale(${s}) translate(-256 -256)">
    <rect x="52" y="170" width="408" height="190" rx="34" fill="#000" opacity="0.35" transform="translate(0 12)"/>
    <rect x="52" y="170" width="408" height="190" rx="34" fill="url(#b)"/>
    <rect x="72" y="190" width="368" height="150" rx="20" fill="#16161f"/>
    <path d="M142 214h28v28h28v28h-28v28h-28v-28h-28v-28h28z" fill="#e9e9f2"/>
    <rect x="236" y="296" width="44" height="14" rx="7" fill="#6a6a84" transform="rotate(-20 258 303)"/>
    <rect x="292" y="296" width="44" height="14" rx="7" fill="#6a6a84" transform="rotate(-20 314 303)"/>
    <circle cx="366" cy="278" r="26" fill="#e5483c"/>
    <circle cx="418" cy="250" r="26" fill="#e5483c"/>
    <rect x="236" y="206" width="104" height="10" rx="5" fill="#e5483c" opacity="0.9"/>
  </g>
</svg>`;
}

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'icon.svg'), svg({ maskable: false }));
const browser = await chromium.launch({ executablePath: EDGE });
const render = async (maskable, size, name) => {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg({ maskable })}`);
  await page.screenshot({ path: join(OUT, name), omitBackground: true });
  await page.close();
};
await render(false, 192, 'icon-192.png');
await render(false, 512, 'icon-512.png');
await render(true, 512, 'icon-maskable-512.png');
await render(true, 180, 'apple-touch-icon.png'); // iOS rounds it itself, so it is full-bleed
await browser.close();
