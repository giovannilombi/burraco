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
await b.close();
