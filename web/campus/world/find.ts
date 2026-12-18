import type { Place } from './space';
import { distance } from './recommendations';
import { query } from './core';

/** One call for every name, alias and category in the same map snapshot. */
function ranked(places: readonly Place[], said: string) {
    const words = [said.length];
    function append(text: string) { for (let i = 0; i < text.length; i++) words.push(text.charCodeAt(i)); }
    append(said);
    const offsets = places.map(place => {
        const row = [place.id, place.kind, place.category, ...place.names].join('\0');
        const offset = words.length;
        words.push(row.length, place.tier ?? 3);
        append(row);
        return offset;
    });
    const scores = query('studev_place_scores', words);
    return places.map((place, i) => ({ place, score: scores[offsets[i]!]! })).filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score || (a.place.id < b.place.id ? -1 : a.place.id > b.place.id ? 1 : 0));
}

export function findPlaces(places: readonly Place[], query: string, limit = 8): Place[] {
    return ranked(places, query).slice(0, limit).map(item => item.place);
}

/** The one place meant by a name or an id, or why it cannot be told. */
export function placeMeant(places: readonly Place[], byId: ReadonlyMap<string, Place>, said: string): Place {
    const exact = byId.get(said.trim());
    if (exact) return exact;
    const found = ranked(places, said);
    if (!found.length) throw new Error(`地图里找不到“${said}”。`);
    const top = found[0]!;
    const rivals = found.filter(item => item.score === top.score && item.place.names[0] !== top.place.names[0]);
    if (top.score < 70 && rivals.length) throw new Error(`“${said}”可能是：${[top, ...rivals].slice(0, 4).map(item => item.place.names[0]).join('、')}，说具体一点。`);
    return top.place;
}

/** Where a place is, its own point or else the point of what it lies in. */
const pointOf = (place: Place, byId: ReadonlyMap<string, Place>) => place.centre ?? (place.parent ? byId.get(place.parent)?.centre : undefined);

/** The places of a kind (a category, or a group of them) around one place, nearest first, with how far each is. */
export function placesAround(places: readonly Place[], byId: ReadonlyMap<string, Place>, near: Place, what: string, limit = 8): { place: Place; metres: number }[] {
    const from = pointOf(near, byId);
    if (!from) throw new Error(`地图上没有“${near.names[0] ?? near.id}”的位置。`);
    return places.filter(place => place.id !== near.id && (place.kind === 'place' || place.kind === 'building') && (place.category === what || place.group === what) && place.centre)
        .map(place => ({ place, metres: Math.round(distance(from, place.centre!)) }))
        .sort((a, b) => a.metres - b.metres || (a.place.id < b.place.id ? -1 : 1)).slice(0, limit);
}
