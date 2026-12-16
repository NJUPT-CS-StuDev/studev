import bundled from '../../../campus/guide.json';
import type { Guide } from './guide';

/** Bound once, when the page chooses its campus snapshot. A new edition takes effect on the next visit. */
export let guide: Guide = bundled;
export function bindGuide(edition: Guide | undefined) {
    guide = edition ?? bundled;
}
