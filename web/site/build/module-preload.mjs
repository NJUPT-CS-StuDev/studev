import { readdir, readFile, writeFile } from 'node:fs/promises';

/**
 * Every page names the whole static import graph of its scripts and islands up front. A browser otherwise finds a
 * module's imports only after fetching it, so a page whose island is four imports deep waits four round trips before
 * it can render; with the graph preloaded it waits one.
 */
export default function modulePreload() {
    const graph = new Map();
    // The map's renderer is imported dynamically (one of two builds is chosen at run time), so the static graph above
    // never names it. The WebGPU build is the one nearly every visitor runs; fetching it and its WebAssembly with the
    // page instead of after the page's own scripts start takes a round trip and a compile off the first frame.
    const renderer = { module: '', wasm: '' };
    return {
        name: 'studev-module-preload',
        hooks: {
            'astro:config:setup': ({ updateConfig }) => updateConfig({ vite: { plugins: [{
                name: 'studev-module-graph',
                apply: 'build',
                generateBundle(_options, bundle) {
                    for (const chunk of Object.values(bundle)) {
                        if (chunk.type === 'chunk' && chunk.fileName.startsWith('_astro/')) graph.set('/' + chunk.fileName, chunk.imports.map(path => '/' + path));
                        if (chunk.type === 'chunk' && chunk.facadeModuleId?.replaceAll('\\', '/').endsWith('twinview/pkg/webgpu-only/twinview.js')) {
                            renderer.module = '/' + chunk.fileName;
                            const wasm = [...(chunk.viteMetadata?.importedAssets ?? [])].find(name => name.endsWith('.wasm'));
                            if (wasm) renderer.wasm = '/' + wasm;
                        }
                    }
                },
            }] } }),
            'astro:build:done': async ({ dir }) => {
                // Vite removes CSS-only chunks after generateBundle. Only preload files that were written.
                const files = (await readdir(dir, { recursive: true })).map(file => file.replaceAll('\\', '/'));
                const emitted = new Set(files.map(file => '/' + file));
                for (const file of files) {
                    if (!file.endsWith('.html')) continue;
                    const page = new URL(file, dir);
                    const html = await readFile(page, 'utf8');
                    const named = new Set([...html.matchAll(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/g), ...html.matchAll(/<link\b[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+)"/g)].map(match => match[1]));
                    const entries = [...named, ...[...html.matchAll(/\b(?:component|renderer|before-hydration)-url="([^"]+)"/g)].map(match => match[1])];
                    const closure = new Set();
                    const visit = (path) => {
                        if (closure.has(path) || !graph.has(path)) return;
                        closure.add(path);
                        for (const dep of graph.get(path)) visit(dep);
                    };
                    for (const entry of entries) visit(entry);
                    // Low priority: the graph is fetched as soon as the render-blocking styles and fonts are in, not in
                    // their way (measured on Lighthouse's mobile network: first paint 3.2 s with no preloads, 4.2 s
                    // with preloads at the default priority, 2.1 s at low priority; the largest paint no later).
                    let links = [...closure].filter(path => emitted.has(path) && !named.has(path)).map(path => `<link rel="modulepreload" fetchpriority="low" href="${path}">`).join('');
                    if (renderer.module && entries.some(path => /MapApp\./.test(path))) {
                        // Only where WebGPU exists: a WebGL-only browser runs the other build and would fetch both.
                        const wasm = renderer.wasm ? `;l=document.createElement('link');l.rel='preload';l.as='fetch';l.type='application/wasm';l.crossOrigin='';l.href=${JSON.stringify(renderer.wasm)};document.head.append(l)` : '';
                        links += `<script>if(navigator.gpu){let l=document.createElement('link');l.rel='modulepreload';l.href=${JSON.stringify(renderer.module)};document.head.append(l)${wasm}}</script>`;
                    }
                    if (links) await writeFile(page, html.replace('</head>', links + '</head>'));
                }
            },
        },
    };
}
