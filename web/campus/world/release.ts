export const CAMPUS_RELEASE_V5_PATH = '/campus-release-v5.json';
export const CAMPUS_POINTER_V5_PATH = '/campus-pointer-v5.json';
export const V5_PATH_PREFIX = 'v5-';
export const V5_BROWSER_RELEASE_CACHE = 'studev-campus-release-v5';
export const V5_DATA_CACHE = 'studev-public-v5-data';
export const V5_META_CACHE = 'studev-current-v5-campus';
export const TWIN_FORMAT = 'njupt-twin/2';
export const WAYFIND_FORMAT = 'wayfind-graph/2';
export const CAMPUS_MAP_ID = '仙林';
export const CAMPUS_MAP_FILES = ['entities.json', 'model.json', 'network.json'] as const;
export const TWIN_CAMPUS_PATH = `${CAMPUS_MAP_ID}/twin`;
export const TWIN_FILES = { manifest: 'manifest.json', pack: 'twin.pack' } as const;

export interface AssetReceipt { bytes: number; sha256: string }
export interface ReleaseAsset extends AssetReceipt { url: string }
export interface TwinRelease { manifest: ReleaseAsset; pack: ReleaseAsset }

export function isAssetReceipt(value: unknown): value is AssetReceipt {
    if (!value || typeof value !== 'object') return false;
    const r = value as AssetReceipt;
    return Number.isSafeInteger(r.bytes) && r.bytes > 0 && typeof r.sha256 === 'string' && /^[a-f0-9]{64}$/.test(r.sha256);
}

export const twinAssetPath = (mapBase: string, role: keyof typeof TWIN_FILES) => `${mapBase}/${TWIN_CAMPUS_PATH}/${TWIN_FILES[role]}`;


/** One public snapshot. Readers keep it for their whole visit; a new snapshot
 * becomes current on the next visit or when the reader accepts the update. */
export interface CampusPointer {
    version: string; base: string; built_at: string;
    teaching: string; exams: string | null; labs: string | null; rooms: string;
    map_version: string; data_version: string; knowledge_version: string;
    map_base: string; knowledge_base: string; search_base: string; texts_base: string;
    search_stable_base?: string;
    /** The encodings of the release's binary resources; a client that reads others cannot use it (formats.ts). */
    formats: ReleaseFormats;
    twin: TwinRelease;
}

export interface ReleaseFormats { search: string; twin: typeof TWIN_FORMAT; wayfind: typeof WAYFIND_FORMAT }

export interface CampusRelease extends CampusPointer {
    core?: string[]; all?: string[]; bytes?: number;
}

/** The live locator for online browsing. The installer reads the full release to discover its files. */
export function campusPointer(release: CampusRelease): CampusPointer {
    const {
        version, base, built_at, teaching, exams, labs, rooms, map_version, data_version, knowledge_version,
        map_base, knowledge_base, search_base, texts_base, search_stable_base, formats, twin,
    } = release;
    return {
        version, base, built_at, teaching, exams, labs, rooms, map_version, data_version, knowledge_version,
        map_base, knowledge_base, search_base, texts_base, search_stable_base, formats,
        twin,
    };
}

/** A pointer omits the inventory. Both forms describe the same v5 encodings. */
export function validV5Release(value: unknown): value is CampusRelease {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const r = value as CampusRelease;
    const name = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9._-]+$/.test(v);
    const path = (v: unknown, prefix: string) => typeof v === 'string'
        && new RegExp(`^/${prefix}/${V5_PATH_PREFIX}[A-Za-z0-9._-]+$`).test(v);
    const asset = (value: unknown, role: keyof typeof TWIN_FILES) =>
        isAssetReceipt(value) && (value as ReleaseAsset).url === twinAssetPath(r.map_base, role);
    const f = r.formats;
    return name(r.version) && r.version.startsWith(V5_PATH_PREFIX) && r.base === `/data/${r.version}` && typeof r.built_at === 'string' && Number.isFinite(Date.parse(r.built_at))
        && name(r.teaching) && name(r.rooms) && (r.exams === null || name(r.exams)) && (r.labs === null || name(r.labs))
        && path(r.map_base, 'space') && path(r.knowledge_base, 'knowledge') && path(r.search_base, 'search') && path(r.texts_base, 'texts')
        && (r.search_stable_base === undefined || (r.search_stable_base !== r.search_base && path(r.search_stable_base, 'search')))
        && !!f && typeof f === 'object' && Object.keys(f).length === 3 && typeof f.search === 'string' && f.search.length > 0
        && f.twin === TWIN_FORMAT && f.wayfind === WAYFIND_FORMAT
        && !!r.twin && asset(r.twin.manifest, 'manifest') && asset(r.twin.pack, 'pack');
}

/** The public map is exactly five files. Indoor author inputs are built into model.json. */
export function v5MapFiles(mapBase: string): string[] {
    return [
        ...CAMPUS_MAP_FILES.map(name => `${mapBase}/${CAMPUS_MAP_ID}/${name}`),
        twinAssetPath(mapBase, 'manifest'), twinAssetPath(mapBase, 'pack'),
    ];
}

/** Native package directories point at independently published components. */
export function bundledComponents(snapshot: CampusPointer) {
    return {
        space: snapshot.map_base, knowledge: snapshot.knowledge_base, search: snapshot.search_base,
        'search-base': snapshot.search_stable_base, texts: snapshot.texts_base,
    };
}

/** An inventory may not import a legacy namespace or a second copy of a component. */
export function v5ResourcePaths(snapshot: CampusRelease): string[] {
    if (!Array.isArray(snapshot.all) || !snapshot.all.length || !Array.isArray(snapshot.core) || !snapshot.core.length) {
        throw new Error('the v5 campus release has no complete resource inventory');
    }
    const maps = new Set(v5MapFiles(snapshot.map_base));
    const components = bundledComponents(snapshot);
    const bases = [snapshot.base, ...Object.values(components)].filter((base): base is string => Boolean(base));
    const mirrors = Object.keys(components).map(name => `${snapshot.base}/${name}/`);
    const unique = new Set<string>();
    for (const path of snapshot.all) {
        if (typeof path !== 'string' || !bases.some(base => path.startsWith(base + '/')) || path.includes('\\')
            || path.split('/').slice(1).some(part => !part || part === '.' || part === '..') || path.includes('\0')
            || mirrors.some(prefix => path.startsWith(prefix)) || unique.has(path)) {
            throw new Error(`invalid v5 resource path: ${path}`);
        }
        if (path.startsWith(snapshot.map_base + '/') && !maps.has(path)) throw new Error(`unexpected v5 map asset: ${path}`);
        unique.add(path);
    }
    const core = snapshot.core;
    if (new Set(core).size !== core.length || !core.every(path => unique.has(path))
        || ![...maps].every(path => unique.has(path) && core.includes(path))) {
        throw new Error('v5 inventory omitted a required map or core asset');
    }
    return [...unique];
}

export function older(a: CampusPointer, b: CampusPointer) {
    const order = Date.parse(a.built_at) - Date.parse(b.built_at);
    return order < 0 || order === 0 && a.version < b.version;
}

/** Network reads and decoding happen outside the lock. Re-check the winner just before committing. */
export function withReleaseLock<T>(commit: () => Promise<T>): Promise<T> {
    return globalThis.navigator?.locks ? navigator.locks.request(V5_BROWSER_RELEASE_CACHE, commit) : commit();
}

export function releaseAt<T extends CampusPointer>(release: T, origin: string, local = false): T {
    const at = (path: string) => new URL(local ? '/public' + new URL(path, origin).pathname : path, origin).href.replace(/\/$/, '');
    return { ...release, base: at(release.base), map_base: at(release.map_base), knowledge_base: at(release.knowledge_base), search_base: at(release.search_base),
        ...(release.search_stable_base ? { search_stable_base: at(release.search_stable_base) } : {}), texts_base: at(release.texts_base),
        twin: {
            manifest: { ...release.twin.manifest, url: at(release.twin.manifest.url) },
            pack: { ...release.twin.pack, url: at(release.twin.pack.url) },
        } };
}

/** Resource lists contain file paths, including literal #, % and Unicode. */
export function resourceAt(path: string, entry: string): string {
    return new URL(path.split('/').map(encodeURIComponent).join('/'), entry).href;
}
