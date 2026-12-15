// @ts-check
import { defineConfig } from 'astro/config';
import product from './product.json' with { type: 'json' };
import { semester } from './web/site/build/semester.mjs';
import sitemap from '@astrojs/sitemap';
import react from '@astrojs/react';
import localFonts from './web/site/build/local-fonts.mjs';
import webTokens from './web/site/build/web-tokens.mjs';
import searchPreload from './web/site/build/search-preload.mjs';
import modulePreload from './web/site/build/module-preload.mjs';
import { copyFile } from 'node:fs/promises';

const excludedSitemapPaths = new Set([
  '/404',
  '/login',
  '/signed-in',
  '/moved',
  '/account',
  '/members',
  '/forms',
  '/world/runtime',
  '/world/next',
  '/world/next/probe',
  '/life/organizational-genesis',
  '/life/anti-formalism-council',
]);

export default defineConfig({
  site: product.origin,
  devToolbar: { enabled: false },
  srcDir: './web',
  publicDir: './web/public',
  prefetch: {
    prefetchAll: true,
    defaultStrategy: 'hover',
  },
  vite: {
    define: semester(),
    // Only source files participate in hot reload. Native builds and immutable
    // snapshots contain hundreds of thousands of files and are replaced atomically.
    server: { watch: { ignored: [
      /[\\/]\.data(?:[\\/]|$)/,
      /[\\/](?:android[\\/](?:app|kernels|build|\.gradle)|windows[\\/](?:StuDev|kernels|Tests)|cli[\\/]target)(?:[\\/]|$)/,
      /[\\/]core[\\/]target[\\/](?:debug|release|browser|[^\\/]+[\\/](?:debug|release)[\\/](?:build|deps|incremental|\.fingerprint))(?:[\\/]|$)/,
      /[\\/]public[\\/](?:data|space|knowledge|texts|search|world)(?:[\\/]|$)/,
    ] } },
    // The campus renderer loads its own wasm beside its modules; pre-bundling would move the modules away from it.
    optimizeDeps: { exclude: ['twinview'] },
  },
  integrations: [react(), webTokens(), searchPreload(), modulePreload(), localFonts(), {
    // EdgeOne reads edgeone.json from the project root; a copy beside the built
    // files covers deployments of the output directory alone.
    name: 'studev-edgeone-config',
    hooks: { 'astro:build:done': async ({ dir }) => {
      await copyFile('edgeone.json', new URL('edgeone.json', dir));
    } },
  }, sitemap({
    filter: (page) => !excludedSitemapPaths.has(new URL(page).pathname.replace(/\/$/, '')),
  })],
});
