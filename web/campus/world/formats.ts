import { SEARCH_BUNDLE_FORMAT } from 'wasm-search';
import { TWIN_FORMAT, WAYFIND_FORMAT, type ReleaseFormats } from './release.ts';

/** The only formats consumed by this v5 build. */
export const FORMATS: ReleaseFormats = { search: SEARCH_BUNDLE_FORMAT, twin: TWIN_FORMAT, wayfind: WAYFIND_FORMAT };

export const readsV5Formats = (formats: unknown): formats is ReleaseFormats => {
    if (!formats || typeof formats !== 'object' || Array.isArray(formats) || Object.keys(formats).length !== 3) return false;
    const value = formats as ReleaseFormats;
    return value.search === FORMATS.search && value.twin === FORMATS.twin && value.wayfind === FORMATS.wayfind;
};
