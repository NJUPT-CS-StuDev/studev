// Preparation and verification only until an owner selects a destination
// that preserves every existing 4.5 entry and immutable asset.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import product from '../../product.json' with { type: 'json' };
import { readsV5Formats } from '../../src/campus/world/formats.ts';
import { CAMPUS_POINTER_V5_PATH, CAMPUS_RELEASE_V5_PATH, campusPointer, validV5Release } from '../../src/campus/world/release.ts';
import { prepareSite, directoryBytes, v5SiteHeaders } from './site.ts';
import { verifyPublishedTwin } from './twin.ts';
import { requireInstalledWayfindV5 } from './wayfind-v5.ts';
import { v5PublishMode } from './channel-v5.ts';

const mode = v5PublishMode(process.argv.slice(2));
const snapshot = await (await import('../../src/pwa/release.ts')).offlineRelease();
if (!validV5Release(snapshot) || !readsV5Formats(snapshot.formats)) throw new Error('local snapshot is not a valid v5 release');
const wasm = await requireInstalledWayfindV5();
const entry = new URL(CAMPUS_RELEASE_V5_PATH, product.campusOrigin).href;
if (mode === 'prepare') {
    const tempBase = process.env.RUNNER_TEMP || (process.platform === 'win32' ? 'D:/Temp/studev-v5-data' : '/tmp/studev-v5-data');
    await mkdir(tempBase, { recursive: true });
    const output = await mkdtemp(join(tempBase, 'data-'));
    const contents = join(output, 'additive');
    await prepareSite(contents, snapshot);
    // A separate handoff, never a root configuration change inside the
    // additive output. Its headers apply only to v5 paths.
    await writeFile(join(output, 'v5-headers.json'), JSON.stringify(v5SiteHeaders(snapshot)));
    await writeFile(join(output, 'v5-staging.json'), JSON.stringify({ entry, version: snapshot.version, bytes: await directoryBytes(contents), wayfindWasmSha256: wasm }));
    console.log(`prepared v5-only data at ${contents}`);
} else {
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
    await verifyPublishedTwin(entry, join(process.cwd(), 'public'), snapshot.twin);
    console.log(`v5 entries and pack ranges verified at ${entry}`);
}
