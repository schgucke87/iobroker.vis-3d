/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import pkg from './package.json';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { version } = pkg;

/**
 * The app icons keep their file names (public/icons), so phones and browsers would
 * take an old icon from their cache when the logo changes – e.g. when installing the
 * app on Android. Their references in index.html and the manifest get a fingerprint
 * of the file (?v=…); a changed icon has a new address. The manifest's address too.
 */
function versionIcons() {
  let outDir = '';
  const stamp = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 10);
  const withStamps = (text: string) =>
    text.replace(/(["'(])((?:\.\/)?icons\/[\w.-]+\.(?:png|svg))(?:\?v=\w+)?/g, (all, pre: string, ref: string) => {
      const file = join(outDir, ref.replace(/^\.\//, ''));
      return existsSync(file) ? `${pre}${ref}?v=${stamp(file)}` : all;
    });
  return {
    name: 'version-icons',
    apply: 'build' as const,
    configResolved(c: { build: { outDir: string }; root: string }) {
      outDir = join(c.root, c.build.outDir);
    },
    closeBundle() {
      const manifest = join(outDir, 'manifest.webmanifest');
      if (existsSync(manifest)) writeFileSync(manifest, withStamps(readFileSync(manifest, 'utf8')));
      const html = join(outDir, 'index.html');
      if (!existsSync(html)) return;
      let text = withStamps(readFileSync(html, 'utf8'));
      if (existsSync(manifest)) text = text.replace(/manifest\.webmanifest(?:\?v=\w+)?/, `manifest.webmanifest?v=${stamp(manifest)}`);
      writeFileSync(html, text);
    },
  };
}

// The frontend lives in src-www/ and is built into www/, which the ioBroker
// web adapter serves at /vis-3d/.
export default defineConfig({
  root: 'src-www',
  base: './',
  plugins: [react(), versionIcons()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  build: {
    outDir: '../www',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
    // older tablets on the wall (e.g. iPad Air 2: at most iPadOS/Safari 15) must still run the view;
    // Vite's default (Safari 16.4) leaves syntax in that Safari 15 cannot read (class static blocks)
    target: ['es2020', 'safari15', 'chrome100', 'firefox100'],
    cssTarget: ['safari15', 'chrome100', 'firefox100'],
  },
  test: {
    // keep the injected version available in tests too

    root: '.',
    include: ['src-www/src/**/*.test.ts'],
  },
});
