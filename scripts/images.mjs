// Genera icone e immagine di anteprima a partire da icon.svg: node scripts/images.mjs
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const svg = readFileSync('public/icon.svg', 'utf8');
const b = await chromium.launch({ channel: 'chrome' });
const shot = async (w, h, html, path, transparent) => {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  await p.setContent(`<style>*{margin:0}body{width:${w}px;height:${h}px;display:grid;place-items:center;overflow:hidden}</style>${html}`);
  await p.screenshot({ path: `public/${path}`, omitBackground: transparent });
  await p.close();
};
const at = (s, sv = svg) => sv.replace('<svg ', `<svg width="${s}" height="${s}" `);
await shot(192, 192, at(192), 'icon-192.png', true);
await shot(512, 512, at(512), 'icon-512.png', true);
await shot(512, 512, `<body style="background:#1c6b50">${at(420, svg.replace('rx="112"', ''))}`, 'icon-maskable.png');
await shot(1200, 630, `<body style="background:#1c6b50">${at(620, svg.replace('rx="112"', ''))}`, 'og.png');
// Simbolo bianco per la barra delle notifiche di Android.
await shot(96, 96, '<svg width="96" height="96" viewBox="0 0 24 24"><path fill="#fff" d="M12 21.5C7 17 2.5 13.3 2.5 8.4A5 5 0 0 1 12 6a5 5 0 0 1 9.5 2.400c0 4.900-4.500 8.600-9.500 13.100z"/></svg>', 'badge.png', true);
await b.close();
