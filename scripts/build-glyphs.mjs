// Builds src/app/ui/icons.gen.ts — the Gila Duo glyphs — from Phosphor Icons 2.1 (MIT,
// © 2023 Phosphor Icons). Each glyph is [light, line]: the solid "light" layer (Phosphor's
// 20%-opacity duotone path, re-inked by CSS) and the ink line. Controls are line-only.
// Usage: npm run glyphs   — commit the output; nothing from Phosphor ships at runtime.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const assets = resolve(root, 'node_modules/@phosphor-icons/core/assets');
const OUT = resolve(root, 'src/app/ui/icons.gen.ts');

// Our circles for the privacy family, on Phosphor's `intersect` geometry (r 72 at 96,96 and 160,160).
const LEFT = 'M24,96a72,72,0,1,0,144,0a72,72,0,1,0,-144,0Z';
const RIGHT = 'M88,160a72,72,0,1,0,144,0a72,72,0,1,0,-144,0Z';

/** App IconName → [Phosphor name, mode]. mode: 'duo' | 'line' (control, no light) | a light path override; or ['custom', [light, line]]. */
const MAP = {
  // controls — line only; the button around them is the light
  plus: ['plus', 'line'], minus: ['minus', 'line'], check: ['check', 'line'], x: ['x', 'line'],
  'chevron-right': ['caret-right', 'line'], 'chevron-left': ['caret-left', 'line'],
  'chevron-down': ['caret-down', 'line'], 'chevron-up': ['caret-up', 'line'],
  arrow: ['arrow-right', 'line'], 'arrow-back': ['arrow-left', 'line'],
  more: ['dots-three', 'line'], grip: ['dots-six-vertical', 'line'],
  undo: ['arrow-u-up-left', 'line'], refresh: ['arrow-clockwise', 'line'], swap: ['arrows-left-right', 'line'],
  // interface
  search: ['magnifying-glass', 'duo'], gear: ['gear-six', 'duo'], bell: ['bell', 'duo'],
  repeat: ['repeat', 'duo'], calendar: ['calendar-blank', 'duo'], clock: ['clock', 'duo'],
  user: ['user', 'duo'], lock: ['lock-simple', 'duo'],
  ours: ['intersect', 'duo'], mine: ['intersect', LEFT], theirs: ['intersect', RIGHT],
  bag: ['tote', 'duo'], basket: ['basket', 'duo'], sparkle: ['sparkle', 'duo'], sun: ['sun', 'duo'],
  lines: ['list-bullets', 'duo'], folders: ['squares-four', 'duo'], folder: ['folder-simple', 'duo'],
  trash: ['trash', 'duo'], edit: ['pencil-simple', 'duo'], copy: ['copy', 'duo'], archive: ['archive', 'duo'],
  heart: ['heart', 'duo'], 'heart-fill': ['heart', 'duo'], plane: ['airplane-tilt', 'duo'],
  move: ['arrow-square-in', 'duo'], share: ['export', 'duo'], note: ['note', 'duo'], steps: ['list-checks', 'duo'],
  device: ['device-mobile', 'duo'], keyboard: ['keyboard', 'duo'], download: ['tray-arrow-down', 'duo'], upload: ['tray-arrow-up', 'duo'],
  snooze: ['bell-z', 'duo'], skip: ['skip-forward', 'duo'], pause: ['pause', 'duo'], play: ['play', 'duo'], 'play-circle': ['play-circle', 'duo'], funnel: ['funnel-simple', 'duo'], tag: ['tag', 'duo'],
  cart: ['shopping-cart-simple', 'duo'], link: ['link', 'duo'], eye: ['eye', 'duo'], 'eye-off': ['eye-slash', 'duo'],
  moon: ['moon', 'duo'], hand: ['hand', 'duo'], pin: ['push-pin', 'duo'], urgent: ['lightning', 'duo'],
  layout: ['layout', 'duo'], sliders: ['sliders-horizontal', 'duo'], sort: ['sort-descending', 'duo'], inbox: ['tray', 'duo'], stack: ['rows', 'duo'],
  request: ['hand-waving', 'duo'], cards: ['cards', 'duo'], history: ['clock-counter-clockwise', 'duo'],
  rewind: ['rewind', 'duo'], 'cloud-up': ['cloud-arrow-up', 'duo'],
  'bell-ringing': ['bell-ringing', 'duo'], eraser: ['eraser', 'duo'], key: ['key', 'duo'], speaker: ['speaker-high', 'duo'],
  vibrate: ['vibrate', 'duo'], browser: ['browser', 'duo'], task: ['check-circle', 'duo'], shows: ['stack-plus', 'duo'],
  // our own: a task's subtask (an elbow down into a row), drawn on the same grid
  subtask: ['custom', ['M196,168L156,128L156,208Z', 'M52,48A8,8,0,0,1,68,48V128A32,32,0,0,0,100,160H196A8,8,0,0,1,196,176H100A48,48,0,0,1,52,128ZM161.66,122.34L201.66,162.34A8,8,0,0,1,190.34,173.66L150.34,133.66A8,8,0,0,1,161.66,122.34ZM150.34,202.34L190.34,162.34A8,8,0,0,1,201.66,173.66L161.66,213.66A8,8,0,0,1,150.34,202.34Z']], 'user-plus': ['user-plus', 'duo'], badge: ['notification', 'duo'],
  chats: ['chats-circle', 'duo'], whatsapp: ['whatsapp-logo', 'duo'], lightbulb: ['lightbulb', 'duo'], image: ['image', 'duo'], scribble: ['scribble-loop', 'duo'],
  // cursors (a computer's mouse): drawn in my colour, ui/cursors.ts
  'cursor-arrow': ['cursor', 'duo'], 'hand-pointing': ['hand-pointing', 'duo'], 'hand-grabbing': ['hand-grabbing', 'duo'], 'cursor-rotate': ['arrow-clockwise', 'duo'], 'cursor-scale': ['arrows-out-simple', 'duo'],
  // projects
  home: ['house', 'duo'], gift: ['gift', 'duo'], book: ['book-open', 'duo'], car: ['car', 'duo'],
  paw: ['paw-print', 'duo'], wallet: ['wallet', 'duo'], film: ['film-slate', 'duo'], utensils: ['fork-knife', 'duo'],
  leaf: ['leaf', 'duo'], dumbbell: ['barbell', 'duo'], briefcase: ['briefcase', 'duo'], star: ['star', 'duo'],
  music: ['music-notes', 'duo'], wrench: ['wrench', 'duo'], baby: ['baby', 'duo'], plant: ['potted-plant', 'duo'],
  cake: ['cake', 'duo'], graduation: ['graduation-cap', 'duo'], broom: ['broom', 'duo'],
  'cooking-pot': ['cooking-pot', 'duo'], coffee: ['coffee', 'duo'], 'first-aid': ['first-aid', 'duo'],
  suitcase: ['suitcase-rolling', 'duo'],
  // grocery aisles
  carrot: ['carrot', 'duo'], bread: ['bread', 'duo'], cheese: ['cheese', 'duo'], fish: ['fish', 'duo'],
  bowl: ['bowl-food', 'duo'], jar: ['jar-label', 'duo'], pepper: ['pepper', 'duo'], cookie: ['cookie', 'duo'], snowflake: ['snowflake', 'duo'],
  drink: ['pint-glass', 'duo'], spray: ['spray-bottle', 'duo'], soap: ['hand-soap', 'duo'],
  // home departments
  bath: ['bathtub', 'duo'], bed: ['bed', 'duo'], armchair: ['armchair', 'duo'], package: ['package', 'duo'],
};

// 0.1 unit on a 256 grid is 0.01 px at 24 px: invisible, and ~10% smaller.
// A rounded number that loses its sign or point ("-.05" → "0", "8.27.04" → "8.3" + "0") would run
// into the number before it, so it gets a space when it follows a digit or a point.
const round = (d) =>
  d.replace(/-?\d*\.\d+/g, (m, at, all) => {
    const v = String(Math.round(parseFloat(m) * 10) / 10 || 0);
    return !v.startsWith('-') && /[\d.]/.test(all[at - 1] ?? '') ? ` ${v}` : v;
  });

const out = [];
for (const [name, [ph, mode]] of Object.entries(MAP)) {
  if (ph === 'custom') {
    out.push(`  '${name}': ['${mode[0]}', '${mode[1]}'],`);
    continue;
  }
  const file = mode === 'line' ? `${assets}/regular/${ph}.svg` : `${assets}/duotone/${ph}-duotone.svg`;
  const svg = readFileSync(file, 'utf8');
  const light = [], line = [];
  for (const [, tag, attrs] of svg.matchAll(/<(\w+)\b([^>]*?)\/>/g)) {
    if (tag !== 'path') throw new Error(`${name}: unexpected <${tag}> in ${file}`);
    const d = /\sd="([^"]+)"/.exec(attrs)[1];
    (/opacity="0\.2"/.test(attrs) ? light : line).push(d);
  }
  const l = mode === 'line' ? null : mode === 'duo' ? light.join('') : mode;
  if (mode === 'duo' && !l) throw new Error(`${name}: ${ph} has no duotone layer`);
  out.push(`  '${name}': [${l ? `'${round(l)}'` : 'null'}, '${round(line.join(''))}'],`);
}

writeFileSync(
  OUT,
  `/*! Gila Duo glyphs, derived from Phosphor Icons 2.1 — © 2023 Phosphor Icons, MIT License (docs/THIRD-PARTY.md). */\n` +
    `// Generated by scripts/build-glyphs.mjs. Do not edit; add a row to MAP and run npm run glyphs.\n` +
    `// Each glyph: [light layer | null for controls, ink line], on a 256 grid.\n` +
    `export const GLYPHS = {\n${out.join('\n')}\n} as const satisfies Record<string, readonly [string | null, string]>;\n\n` +
    `export type IconName = keyof typeof GLYPHS;\n`,
);
console.log(`glyphs: ${out.length} → ${OUT}`);

// ---------------------------------------------------------------- the library
// Everything in Phosphor a household might pin to a project or a category (not brands,
// arrows, text editing or developer tools), with its search words. A chunk of its own,
// loaded only when the icon picker opens or a project uses one (src/app/ui/library.ts).
const LIB_OUT = resolve(root, 'src/app/ui/iconLibrary.gen.ts');
const { icons: META } = await import(resolve(root, 'node_modules/@phosphor-icons/core/dist/index.mjs'));
const SKIP = new Set(['brands', 'arrows', 'editor', 'technology & development']);
/** Phosphor's categories, as the picker's chips. */
const GROUP = {
  objects: 'home', 'health & wellness': 'health', nature: 'nature', weather: 'nature', 'maps & travel': 'travel',
  people: 'people', games: 'fun', media: 'fun', finances: 'money', commerce: 'money', office: 'work',
  communications: 'work', system: 'more', design: 'more',
};
const lib = [];
const info = [];
for (const m of META) {
  const cats = m.categories.filter((c) => !SKIP.has(c));
  if (!cats.length || m.name.endsWith('-logo')) continue;
  const svg = readFileSync(`${assets}/duotone/${m.name}-duotone.svg`, 'utf8');
  const light = [], line = [];
  let ok = true;
  for (const [, tag, attrs] of svg.matchAll(/<(\w+)\b([^>]*?)\/>/g)) {
    if (tag !== 'path') { ok = false; break; }
    const d = /\sd="([^"]+)"/.exec(attrs)[1];
    (/opacity="0\.2"/.test(attrs) ? light : line).push(d);
  }
  if (!ok || !line.length) continue;
  lib.push(`  '${m.name}': [${light.length ? `'${round(light.join(''))}'` : 'null'}, '${round(line.join(''))}'],`);
  const words = [...new Set([...m.name.split('-'), ...m.tags.map((t) => t.replace(/\*/g, '').toLowerCase())])].join(' ').replace(/'/g, '');
  info.push(`  ['${m.name}', '${GROUP[cats[0]] ?? 'more'}', '${words}'],`);
}
writeFileSync(
  LIB_OUT,
  `/*! Icon library, derived from Phosphor Icons 2.1 — © 2023 Phosphor Icons, MIT License (docs/THIRD-PARTY.md). */\n` +
    `// Generated by scripts/build-glyphs.mjs. Do not edit; run npm run glyphs.\n` +
    `// [light layer | null, ink line] on a 256 grid, as icons.gen.ts.\n` +
    `export const LIBRARY: Record<string, readonly [string | null, string]> = {\n${lib.join('\n')}\n};\n\n` +
    `/** [name, group, search words] */\n` +
    `export const LIBRARY_INFO: ReadonlyArray<readonly [string, string, string]> = [\n${info.join('\n')}\n];\n`,
);
console.log(`library: ${lib.length} → ${LIB_OUT}`);
