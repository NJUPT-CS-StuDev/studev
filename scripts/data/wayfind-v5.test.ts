import { expect, it } from 'vitest';
import { checkWayfindV5, requireInstalledWayfindV5 } from './wayfind-v5';

it('checks the actual package binary and rejects a metadata-only or legacy ABI', async () => {
    await expect(requireInstalledWayfindV5()).resolves.toMatch(/^[a-f0-9]{64}$/);
    await expect(checkWayfindV5({
        initialize: async () => {},
        Router: class {
            route() { return { routes: [{ path: [{ level: 0, heightM: 0 }], segments: [] }] }; }
            free() {}
        },
    }, new Uint8Array())).rejects.toThrow('installed Wayfind cannot read wayfind-graph/2');
});
