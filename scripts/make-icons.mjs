// Generuje ikony PNG z SVG (jednorazowo, lokalnie): node scripts/make-icons.mjs
// Wymaga Playwrighta z Chromium (nie jest potrzebny do działania aplikacji).
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright'); // CommonJS: działa też z globalnej instalacji (NODE_PATH)
import { writeFile } from 'node:fs/promises';

const svg = (pad) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#2f86e6"/><stop offset="1" stop-color="#1757ac"/></linearGradient></defs>
  <rect width="512" height="512" fill="url(#g)"/>
  <g transform="translate(${pad} ${pad}) scale(${(512 - 2 * pad) / 512})">
    <rect x="96" y="300" width="56" height="116" rx="12" fill="#ffffff" opacity="0.35"/>
    <rect x="186" y="250" width="56" height="166" rx="12" fill="#ffffff" opacity="0.35"/>
    <rect x="276" y="270" width="56" height="146" rx="12" fill="#ffffff" opacity="0.35"/>
    <rect x="366" y="190" width="56" height="226" rx="12" fill="#f47230"/>
    <polyline points="96,260 186,200 276,226 394,112" fill="none" stroke="#ffffff" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="394" cy="112" r="26" fill="#ffffff"/>
  </g>
</svg>`;

const targets = [
  ['icons/icon-512.png', 512, 0],
  ['icons/icon-192.png', 192, 0],
  ['icons/apple-touch-icon.png', 180, 0],
  ['icons/icon-maskable-512.png', 512, 56],
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [file, size, pad] of targets) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0">${svg(pad).replace('width="512" height="512"', `width="${size}" height="${size}"`)}</body></html>`);
  await writeFile(file, await page.screenshot({ clip: { x: 0, y: 0, width: size, height: size } }));
  console.log('OK', file);
}
await browser.close();
