import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { GLYPHS } from './src/app/ui/icons.gen';
import { LIBRARY } from './src/app/ui/iconLibrary.gen';

/**
 * Emits /sw.js from src/sw/sw.js with the precache list of this build injected.
 * Fonts are runtime-cached (only the subsets actually used get downloaded),
 * except Latin + Hebrew which are precached for a fully offline first run.
 */
function serviceWorker(): Plugin {
  return {
    name: 'gila-service-worker',
    apply: 'build',
    async generateBundle(_, bundle) {
      // A notification's Done / Tomorrow, done right in the worker when no window is open
      // (src/sw/act.ts): a classic script the worker imports, with the core it needs.
      const { build } = await import('esbuild');
      const act = await build({
        entryPoints: ['src/sw/act.ts'],
        bundle: true,
        format: 'iife',
        globalName: 'GilaAct',
        write: false,
        minify: true,
        target: 'es2020',
        platform: 'browser',
        legalComments: 'inline',
        define: { __BUILD__: JSON.stringify(buildId()) },
      });
      const actJs = act.outputFiles[0].text;
      this.emitFile({ type: 'asset', fileName: 'sw-act.js', source: actJs });
      // The glyphs, as data the worker can draw a notification's picture from (sw.js, `tile`): the
      // app's own (small, kept on the phone) and the library (large, fetched when one is needed).
      this.emitFile({ type: 'asset', fileName: 'glyphs-app.json', source: JSON.stringify(GLYPHS) });
      this.emitFile({ type: 'asset', fileName: 'glyphs-lib.json', source: JSON.stringify(LIBRARY) });
      const files = Object.keys(bundle).filter((f) => {
        if (f.endsWith('.map')) return false;
        if (f.endsWith('.woff2')) return /(latin-wght|hebrew-wght)/.test(f) && !/latin-ext/.test(f);
        return !f.endsWith('.woff');
      });
      const precache = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon.svg', '/sw-act.js', '/glyphs-app.json', ...files.map((f) => `/${f}`)];
      const version = createHash('sha256').update(precache.join('|')).update(actJs).digest('hex').slice(0, 12);
      // The fonts the worker draws a notification's card with (sw.js, `card`): the app's own.
      const font = (re: RegExp) => {
        const f = Object.keys(bundle).find((k) => re.test(k));
        return f ? `/${f}` : null;
      };
      const fonts = {
        'Gila Serif': font(/newsreader-latin-opsz-normal.*\.woff2$/),
        'Gila Serif He': font(/frank-ruhl-libre-hebrew-wght-normal.*\.woff2$/),
        'Gila Sans': font(/figtree-latin-wght-normal.*\.woff2$/),
        'Gila Sans He': font(/heebo-hebrew-wght-normal.*\.woff2$/),
      };
      const source = readFileSync('src/sw/sw.js', 'utf8').replace('__FONTS__', JSON.stringify(fonts)).replace('__VERSION__', version).replace('__BUILD_ID__', buildId().split(' ')[0]).replace('__PRECACHE__', JSON.stringify(precache));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

/** Which build is this? Shown in Settings so you can tell an update arrived. */
function buildId(): string {
  let sha = process.env.GITHUB_SHA?.slice(0, 7) ?? '';
  if (!sha) {
    try {
      sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
      sha = 'dev';
    }
  }
  const d = new Date();
  const stamp = `${d.getUTCDate()} ${d.toLocaleString('en', { month: 'short', timeZone: 'UTC' })} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
  return `${sha} · ${stamp}`;
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  define: { __BUILD__: JSON.stringify(buildId()) },
  build: {
    target: 'es2022',
    sourcemap: false,
    assetsInlineLimit: 0,
    // Keep /*! … */ and @license notices (React, the Phosphor-derived glyphs) in the shipped bundle.
    // The one-file preview (scripts/build-preview.mjs) needs the icon library in the one script.
    rolldownOptions: { output: { comments: { legal: true }, ...(process.env.GILA_ONE_FILE ? { inlineDynamicImports: true } : {}) } },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', ws: true },
    },
  },
});
