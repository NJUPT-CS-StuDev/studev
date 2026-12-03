import { SEARCH_BUNDLE_FORMAT } from 'wasm-search';
import { MODELS_FORMAT } from '../map/model/packing.ts';
import type { GraphData } from 'wayfind';
import { LEGACY_WAYFIND_FORMAT, TWIN_FORMAT, type ReleaseFormats, type WayfindFormat } from './release.ts';

// The type changes with the installed router, so upgrading it cannot leave a
// stale graph gate in place. Native packaging must update in the same release.
export const WAYFIND_FORMAT: GraphData['format'] = LEGACY_WAYFIND_FORMAT;
export interface FormatReader { requireTwin?: boolean; wayfind?: WayfindFormat }

/** The encodings this build reads. A release in any other is one only a newer build can use: the site waits for it,
 * and an installed app that finds it asks to be updated. */
export const FORMATS: ReleaseFormats = { search: SEARCH_BUNDLE_FORMAT, models: MODELS_FORMAT, twin: TWIN_FORMAT, wayfind: WAYFIND_FORMAT };

// During the staged migration, a reader of the legacy map can still open an
// older snapshot. A reader that replaced the map always requires the twin.
export const readsFormats = (formats: ReleaseFormats, { requireTwin = false, wayfind = WAYFIND_FORMAT }: FormatReader = {}) =>
    formats.search === FORMATS.search && formats.models === FORMATS.models
    && (formats.twin === undefined ? !requireTwin : formats.twin === TWIN_FORMAT)
    && (formats.wayfind ?? LEGACY_WAYFIND_FORMAT) === wayfind;
