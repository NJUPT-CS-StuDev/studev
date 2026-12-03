// Preparation and verification only until an owner selects a destination
// that preserves every existing 4.5 entry and immutable asset.
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readsV5Formats } from '../../src/campus/world/formats.ts';
import { CAMPUS_MAP_FILES, CAMPUS_MAP_ID, CAMPUS_POINTER_V5_PATH, CAMPUS_RELEASE_V5_PATH, campusPointer, resourceAt, validV5Release } from '../../src/campus/world/release.ts';
import { prepareSite, directoryBytes, v5SiteHeaders } from './site.ts';
import { verifyPublishedTwin } from './twin.ts';
import { requireInstalledWayfindV5 } from './wayfind-v5.ts';
import { v5Entry, v5Inventory, v5PublishMode } from './channel-v5.ts';

const mode = v5PublishMode(process.argv.slice(2));
const snapshot = await (await import('../../src/pwa/release.ts')).offlineRelease();
if (!validV5Release(snapshot) || !readsV5Formats(snapshot.formats)) throw new Error('local snapshot is not a valid v5 release');
const wasm = await requireInstalledWayfindV5();
if (mode === 'prepare') {
    const tempBase = process.env.RUNNER_TEMP || (process.platform === 'win32' ? 'D:/Temp/studev-v5-data' : '/tmp/studev-v5-data');
    await mkdir(tempBase, { recursive: true });
    const output = await mkdtemp(join(tempBase, 'data-'));
    const contents = join(output, 'additive');
    await prepareSite(contents, snapshot);
    // A separate handoff, never a root configuration change inside the
    // additive output. Its headers apply only to v5 paths.
    await writeFile(join(output, 'v5-headers.json'), JSON.stringify(v5SiteHeaders(snapshot)));
    await writeFile(join(output, 'v5-staging.json'), JSON.stringify({ entries: [CAMPUS_RELEASE_V5_PATH, CAMPUS_POINTER_V5_PATH], version: snapshot.version, bytes: await directoryBytes(contents), wayfindWasmSha256: wasm }));
    console.log(`prepared v5-only data at ${contents}`);
} else {
    const destination = process.env.STUDEV_V5_CAMPUS_ENTRY;
    if (!destination) throw new Error('set STUDEV_V5_CAMPUS_ENTRY to the owner-approved v5 verification URL');
    const entry = v5Entry(destination);
    const pointerEntry = new URL(CAMPUS_POINTER_V5_PATH, entry);
    const [actualResponse, pointerResponse] = await Promise.all([
        fetch(entry, { cache: 'no-cache', signal: AbortSignal.timeout(30_000) }),
        fetch(pointerEntry, { cache: 'no-cache', signal: AbortSignal.timeout(30_000) }),
    ]);
    const actual = actualResponse.ok ? await actualResponse.json() : null;
    const actualPointer = pointerResponse.ok ? await pointerResponse.json() : null;
    const encoded = JSON.stringify(campusPointer(snapshot));
    if (!validV5Release(actual) || JSON.stringify(campusPointer(actual)) !== encoded || JSON.stringify(actualPointer) !== encoded) {
        throw new Error('the v5 release and pointer do not name the staged component set');
    }
    const wanted = v5Inventory(snapshot);
    const published = new Set(v5Inventory(actual));
    if (wanted.length !== published.size || !wanted.every(file => published.has(file))) {
        throw new Error('the v5 publication does not carry the complete staged inventory');
    }
    const publicRoot = join(process.cwd(), 'public');
    await Promise.all([
        verifyPublishedTwin(entry, publicRoot, snapshot.twin),
        ...CAMPUS_MAP_FILES.map(async name => {
            const path = `${snapshot.map_base}/${CAMPUS_MAP_ID}/${name}`;
            const [response, staged] = await Promise.all([
                fetch(resourceAt(path, entry), { signal: AbortSignal.timeout(30_000) }),
                readFile(join(publicRoot, path)),
            ]);
            if (response.status !== 200) {
                await response.body?.cancel();
                throw new Error(`published map asset is unavailable (${response.status}): ${path}`);
            }
            if (!Buffer.from(await response.arrayBuffer()).equals(staged)) throw new Error(`published map asset differs from staging: ${path}`);
        }),
    ]);
    console.log(`v5 entries, map assets and pack ranges verified at ${entry}`);
}
