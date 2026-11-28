// Renders the Gila Hub icon set from one SVG design using the preinstalled Chromium.
// Usage: npm run icons
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'public/icons');
mkdirSync(out, { recursive: true });

const INK = '#0A0A04';
const LEMON = '#EAFF00';

/** The mark: "gila" in the display serif on acid yellow. */
function iconSvg({ size = 512, scale = 1, rounded = false, font = "'Newsreader Variable', Georgia, serif" } = {}) {
  const fs = 196 * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${rounded ? 112 : 0}" fill="${LEMON}"/>
  <text x="256" y="236" dy="0.3em" text-anchor="middle" font-family="${font}" font-weight="500" font-size="${fs}" fill="${INK}" letter-spacing="-9" style="font-variation-settings:'opsz' 72">gila</text>
</svg>`;
}

/** Monochrome badge for Android notifications (alpha only). */
function badgeSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">
  <text x="48" y="40" dy="0.3em" text-anchor="middle" font-family="'Newsreader Variable', Georgia, serif" font-weight="600" font-size="100" fill="#fff" style="font-variation-settings:'opsz' 72">g</text>
</svg>`;
}

// Embed the font (a blank page can't load file:// stylesheets).
const fontData = readFileSync(resolve(root, 'node_modules/@fontsource-variable/newsreader/files/newsreader-latin-opsz-normal.woff2')).toString('base64');
const fontFace = `@font-face{font-family:'Newsreader Variable';src:url(data:font/woff2;base64,${fontData}) format('woff2');font-weight:200 800}`;

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function png(svg, size, file, transparent = false) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<!doctype html><html><head><style>${fontFace}html,body{margin:0;background:${transparent ? 'transparent' : LEMON}}svg{display:block;width:${size}px;height:${size}px}</style></head><body>${svg}</body></html>`,
    { waitUntil: 'networkidle' },
  );
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: resolve(out, file), omitBackground: transparent, clip: { x: 0, y: 0, width: size, height: size } });
  console.log('wrote', file);
}

await png(iconSvg({ rounded: false }), 512, 'icon-512.png');
await png(iconSvg({ rounded: false }), 192, 'icon-192.png');
await png(iconSvg({ rounded: false }), 180, 'apple-touch-icon.png');
await png(iconSvg({ scale: 0.78 }), 512, 'maskable-512.png');
await png(badgeSvg(), 96, 'badge-96.png', true);

// ---- Notification tiles: what a phone shows beside each kind of note (sw.js, LOOK). A square of
// one of our colours with the app's own glyph for that meaning, in ink.
const glyphSrc = readFileSync(resolve(root, 'src/app/ui/icons.gen.ts'), 'utf8');
function glyph(name) {
  const m = new RegExp(`'${name}': \\[(null|'[^']*'), '([^']*)'\\]`).exec(glyphSrc);
  if (!m) throw new Error(`no glyph ${name}`);
  return { light: m[1] === 'null' ? null : m[1].slice(1, -1), line: m[2] };
}
const TILES = {
  reminder: ['#EAFF00', 'bell'],
  urgent: ['#EAFF00', 'urgent'],
  ask: ['#FBC6F2', 'request'],
  did: ['#1BB36A', 'check'],
  back: ['#EFB43D', 'arrow-back'],
  note: ['#EAFF00', 'note'],
  onit: ['#24D1FE', 'play-circle'],
  brief: ['#24D1FE', 'sun'],
};
function tileSvg(color, name) {
  const g = glyph(name);
  // The glyph (a 256 box) at a little over half the tile, centred.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192" viewBox="0 0 192 192">
  <rect width="192" height="192" fill="${color}"/>
  <g transform="translate(44 44) scale(${104 / 256})">
    ${g.light ? `<path d="${g.light}" fill="rgba(255,255,255,0.6)"/>` : ''}
    <path d="${g.line}" fill="${INK}"/>
  </g>
</svg>`;
}
for (const [kind, [color, name]] of Object.entries(TILES)) {
  await page.setViewportSize({ width: 192, height: 192 });
  await page.setContent(`<!doctype html><html><head><style>html,body{margin:0}svg{display:block}</style></head><body>${tileSvg(color, name)}</body></html>`);
  await page.screenshot({ path: resolve(out, `n-${kind}.png`), clip: { x: 0, y: 0, width: 192, height: 192 } });
  console.log('wrote', `n-${kind}.png`);
  // And its small mark for the status bar: the glyph alone, as a white shape (Android tints it).
  const g = glyph(name);
  await page.setViewportSize({ width: 96, height: 96 });
  await page.setContent(
    `<!doctype html><html><head><style>html,body{margin:0;background:transparent}svg{display:block}</style></head><body><svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 256 256"><g transform="translate(20 20) scale(${216 / 256})"><path d="${g.line}" fill="#fff"/></g></svg></body></html>`,
  );
  await page.screenshot({ path: resolve(out, `b-${kind}.png`), omitBackground: true, clip: { x: 0, y: 0, width: 96, height: 96 } });
  console.log('wrote', `b-${kind}.png`);
}
await browser.close();

writeFileSync(resolve(out, 'icon.svg'), iconSvg({ rounded: true, font: "Georgia, 'Times New Roman', serif" }).replace(/ width="512" height="512"/, ''));
console.log('wrote icon.svg');
