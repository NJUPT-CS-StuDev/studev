import { SEARCH_BUNDLE_FORMAT } from 'wasm-search';
import { MODELS_FORMAT } from '../map/model/packing.ts';
import { LEGACY_WAYFIND_FORMAT, TWIN_FORMAT, type ReleaseFormats, type WayfindFormat } from './release.ts';

// This default describes the historic reader. The v5 entry checks /2
// explicitly and packaging probes the actually installed Wayfind binary.
export const WAYFIND_FORMAT = LEGACY_WAYFIND_FORMAT;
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

/** The v5 data channel never falls back to a graph/1 or non-twin snapshot. */
export const readsV5Formats = (formats: ReleaseFormats) =>
    readsFormats(formats, { requireTwin: true, wayfind: 'wayfind-graph/2' });
