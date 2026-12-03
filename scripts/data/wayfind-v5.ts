import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

interface Backend {
    initialize(bytes: Uint8Array): Promise<unknown>;
    Router: new (graph: string) => { route(request: unknown): unknown; free(): void };
}

/** Eager production preflight: the dependency version string is not the
 * contract. Verify a level-qualified path with the actual installed WASM. */
export async function checkWayfindV5(backend: Backend, wasm: Uint8Array): Promise<string> {
    const graph = JSON.stringify({
        format: 'wayfind-graph/2',
        nodes: [[118.93, 32.11, -1, -3, 'test'], [118.93, 32.11, 1, 0, 'test']],
        edges: [[0, 1, 3, 1, -1, 'lift']], shapes: [[]], names: [],
        flags: { walk: 1, bike: 2, steps: 4, connector: 8 },
        targets: { below: [0], above: [1] }, room_targets: ['above'],
    });
    try {
        await backend.initialize(wasm);
        const router = new backend.Router(graph);
        try {
            const raw = router.route({ origin: { type: 'target', id: 'below' }, destination: { type: 'target', id: 'above' }, avoid_steps: true });
            const result = raw as { routes?: { path?: { level: number; heightM: number }[]; segments?: { kind: string }[] }[] };
            const route = result.routes?.[0], start = route?.path?.[0], end = route?.path?.at(-1);
            if (start?.level !== -1 || start.heightM !== -3 || end?.level !== 1 || end.heightM !== 0
                || route?.segments?.filter(section => section.kind === 'lift').length !== 1) {
                throw new Error('expected one level-aware lift');
            }
        } finally { router.free(); }
    } catch (error) {
        throw new Error('installed Wayfind cannot read wayfind-graph/2; the v5 data channel is blocked', { cause: error });
    }
    return createHash('sha256').update(wasm).digest('hex');
}

type InstalledModule = Awaited<typeof import('wayfind')>;
async function loadInstalledWayfind() {
    const wasmFile = new URL('../wasm/wayfind_wasm_bg.wasm', import.meta.resolve('wayfind'));
    const [module, bytes] = await Promise.all([import('wayfind'), readFile(wasmFile)]);
    return { module, wasm: new Uint8Array(bytes) };
}
let installed: ReturnType<typeof loadInstalledWayfind> | undefined;
const installedWayfind = () => installed ??= loadInstalledWayfind();

/** Resolve from this checkout, not a global or metadata-only fallback. */
export async function requireInstalledWayfindV5(): Promise<string> {
    const { module: imported, wasm } = await installedWayfind();
    return checkWayfindV5({
        initialize: bytes => imported.initialize(bytes),
        // The dependency's existing types may still model graph/1. The
        // actual JSON/WASM call is what proves the new binary contract.
        Router: class {
            readonly inner;
            constructor(graph: string) { this.inner = new imported.Router(graph); }
            route(request: unknown) { return this.inner.route(request as Parameters<InstalledModule['Router']['prototype']['route']>[0]); }
            free() { this.inner.free(); }
        },
    }, wasm);
}

/** Validate the actual archived graph with the same parser the clients use. */
export async function verifyInstalledGraphV5(graph: string): Promise<void> {
    const { module, wasm } = await installedWayfind();
    try {
        await module.initialize(wasm);
        const router = new module.Router(graph);
        router.free();
    } catch (error) {
        throw new Error('installed Wayfind rejected the v5 routing graph data', { cause: error });
    }
}
