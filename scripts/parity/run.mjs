import { build } from 'esbuild';
import { semester } from '../../web/site/build/semester.mjs';

// Bind the same academic year as the application before importing the campus client.
await build({
    entryPoints: ['scripts/parity/generate.ts'], outfile: 'node_modules/.cache/parity/generate.mjs',
    bundle: true, platform: 'node', format: 'esm', packages: 'external',
    alias: { '@': './web/campus' },
    define: { ...semester(), 'import.meta.env.DEV': 'false' },
});
await import('../../node_modules/.cache/parity/generate.mjs');
