// When a building or place is named over the map. The map's tier says how prominent a thing is: tier 1 is named from
// afar, 2 closer, 3 close up. A building being taught in is named first of all, with its free rooms. A place inside a
// building is named only once one is close enough to see into it, and a place off the campus a little after one on it.
// Parking is never named: its lots and entrances would bury everything else. The same rules are android/.../map/Labels.kt.
import type { Place } from '../../world/space';
import type { LngLatHeight, Twinview } from 'twinview';

export interface LabelRule { minZoom: number; priority: number }

const BUILDING = [15.1, 16.0, 16.8];
const PLACE = [15.6, 16.4, 17.0];
const INSIDE = 17.4;
const OFF_CAMPUS = 0.4;
const UNNAMED = new Set(['停车场']);

/** How a building or place is named, or null when it is not; `teaching` marks a building whose free rooms are shown. */
export function labelRule(place: Place, byId: ReadonlyMap<string, Place>, teaching = false): LabelRule | null {
    const tier = place.tier ?? 3;
    if (place.kind === 'building') return teaching ? { minZoom: 14.5, priority: 0 } : { minZoom: BUILDING[tier - 1]!, priority: tier };
    if (place.kind !== 'place' || UNNAMED.has(place.category ?? '')) return null;
    const parent = place.parent ? byId.get(place.parent) : undefined;
    const off = !parent;
    let minZoom = PLACE[tier - 1]! + (off ? OFF_CAMPUS : 0);
    for (let at = parent; at; at = at.parent ? byId.get(at.parent) : undefined)
        if (at.kind === 'building') { minZoom = Math.max(minZoom, INSIDE); break; }
    return { minZoom: Math.round(minZoom * 10) / 10, priority: tier + 1 + (off ? 1 : 0) };
}

export interface LabelAnchor<T> { el: T; at: LngLatHeight }

/** Depth belongs to one camera view. While the GPU is reading it, keep just the latest
 * layout. Enqueuing every frame can exhaust the renderer even if we ignore stale results. */
export function labelVisibility<T>(visible: Twinview['visible'], apply: (hidden: Set<T>) => void, failed: (error: unknown) => void) {
    type Layout = LabelAnchor<T>[];
    let latest: Layout | null = null;
    function query(layout: Layout) {
        const finish = (publish: () => void) => {
            if (!latest) return;
            if (latest !== layout) return query(latest);
            latest = null;
            publish();
        };
        // Probe slightly above the anchor to avoid a tie with its own roof.
        void visible(layout.map(({ at: [x, y, z] }) => [x, y, z + 3])).then(
            seen => finish(() => apply(new Set(layout.filter((_, i) => !seen[i]).map(item => item.el)))),
            error => finish(() => failed(error)),
        );
    }
    return {
        check(layout: Layout) {
            const idle = !latest;
            latest = layout;
            if (idle) query(layout);
        },
        dispose() { latest = null; },
    };
}
