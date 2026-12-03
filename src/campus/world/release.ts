export const LEGACY_CAMPUS_RELEASE_PATH = '/campus-release.json';
export const LEGACY_CAMPUS_POINTER_PATH = '/campus-pointer.json';
export const CAMPUS_RELEASE_V5_PATH = '/campus-release-v5.json';
export const CAMPUS_POINTER_V5_PATH = '/campus-pointer-v5.json';
export const CAMPUS_POINTER_PATH = CAMPUS_POINTER_V5_PATH;
export const V5_PATH_PREFIX = 'v5-';
export const V5_BROWSER_RELEASE_CACHE = 'studev-campus-release-v5';
export const V5_DATA_CACHE = 'studev-public-v5-data';
export const V5_META_CACHE = 'studev-current-v5-campus';
export const TWIN_FORMAT = 'njupt-twin/2';
export const LEGACY_WAYFIND_FORMAT = 'wayfind-graph/1';
export type WayfindFormat = typeof LEGACY_WAYFIND_FORMAT | 'wayfind-graph/2';
export const TWIN_CAMPUS_PATH = '仙林/twin';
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
    twin?: TwinRelease;
}

export interface ReleaseFormats { search: string; models: string; twin?: string; wayfind?: string }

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
        ...(twin ? { twin } : {}),
    };
}

export function validRelease(value: unknown): value is CampusRelease {
    if (!value || typeof value !== 'object') return false;
    const r = value as CampusRelease;
    const name = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9._-]+$/.test(v);
    const path = (v: unknown, prefix: string) => {
        if (typeof v !== 'string') return false;
        return new RegExp(`^/${prefix}/[A-Za-z0-9._-]+$`).test(v);
    };
    const asset = (value: unknown, role: keyof typeof TWIN_FILES) =>
        isAssetReceipt(value) && (value as ReleaseAsset).url === twinAssetPath(r.map_base, role);
    const twin = r.formats?.twin === undefined
        ? r.twin === undefined
        : typeof r.formats.twin === 'string' && !!r.twin
            && asset(r.twin.manifest, 'manifest') && asset(r.twin.pack, 'pack');
    return name(r.version) && r.base === `/data/${r.version}` && typeof r.built_at === 'string'
        && name(r.teaching) && name(r.rooms) && (r.exams === null || name(r.exams)) && (r.labs === null || name(r.labs))
        && path(r.map_base, 'space') && path(r.knowledge_base, 'knowledge') && path(r.search_base, 'search') && path(r.texts_base, 'texts')
        && (r.search_stable_base === undefined || (r.search_stable_base !== r.search_base && path(r.search_stable_base, 'search')))
        && !!r.formats && typeof r.formats.search === 'string' && typeof r.formats.models === 'string' && twin
        && (r.formats.wayfind === undefined || typeof r.formats.wayfind === 'string');
}

/** The v5 entries may only locate their own immutable namespace. */
export function validV5Release(value: unknown): value is CampusRelease & { twin: TwinRelease } {
    if (!validRelease(value) || !value.twin || value.formats.twin !== TWIN_FORMAT
        || value.formats.wayfind !== 'wayfind-graph/2' || !value.version.startsWith(V5_PATH_PREFIX)) return false;
    return value.map_base.startsWith('/space/' + V5_PATH_PREFIX)
        && value.knowledge_base.startsWith('/knowledge/' + V5_PATH_PREFIX)
        && value.search_base.startsWith('/search/' + V5_PATH_PREFIX)
        && value.texts_base.startsWith('/texts/' + V5_PATH_PREFIX)
        && (value.search_stable_base === undefined || value.search_stable_base.startsWith('/search/' + V5_PATH_PREFIX));
}

export function releaseAt<T extends CampusPointer>(release: T, origin: string, local = false): T {
    const at = (path: string) => new URL(local ? new URL(path, origin).pathname : path, origin).href.replace(/\/$/, '');
    return { ...release, base: at(release.base), map_base: at(release.map_base), knowledge_base: at(release.knowledge_base), search_base: at(release.search_base),
        ...(release.search_stable_base ? { search_stable_base: at(release.search_stable_base) } : {}), texts_base: at(release.texts_base),
        ...(release.twin ? { twin: {
            manifest: { ...release.twin.manifest, url: at(release.twin.manifest.url) },
            pack: { ...release.twin.pack, url: at(release.twin.pack.url) },
        } } : {}) };
}

/** Resource lists contain file paths, including literal #, % and Unicode. */
export function resourceAt(path: string, entry: string): string {
    return new URL(path.split('/').map(encodeURIComponent).join('/'), entry).href;
}
