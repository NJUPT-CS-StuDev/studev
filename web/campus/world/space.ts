import type { OpeningHours } from '@/world/hours';
import { PRODUCT_CONFIG } from '@/world/product';
// The campus space comes from njupt-map; opening hours are the only place facts
// contributed by the campus facts release and are joined by canonical map id.
import type { GraphData, Position, Endpoint } from 'wayfind';
import { DATA_RELEASE } from '@/world/config';
import { fetchJson } from '@/world/fetch';
import { loadRoomIndex } from '@/world/data';

const CAMPUS = PRODUCT_CONFIG.CAMPUS.id;

interface Entrance { at: Position; source: string }
export interface Place {
    id: string;
    kind: string;                // campus, building, floor, room or place
    parent?: string;             // the entity it lies in; none for a place off the campus
    names: string[];
    centre?: Position;
    levels?: number;
    houses?: string[];
    entrances?: Entrance[];
    floor?: string;
    seats?: number;
    room_kinds?: string[];
    sources: string[];
    category?: string;           // from njupt-map's one vocabulary; a room is a 教室
    group?: string;              // the group the category is in: 教学科研, 生活, 餐饮, 购物, 服务, 文体, 交通, 办公
    tier?: number;               // how prominent the map shows it: 1 from afar, 2 closer, 3 close up
    routing: Endpoint;
    hours?: OpeningHours;
}

interface OpeningRecord { hours: NonNullable<Place['hours']>; sources?: string[] }

export interface Space {
    places: Place[];
    byId: Map<string, Place>;
    /** entities.json exactly as published, for consumers that read the published file itself (walking). */
    published: readonly Place[];
}

export const spaceBase = (campus = CAMPUS) =>
    new URL(`${DATA_RELEASE.map_base}/${encodeURIComponent(campus)}`, location.origin).href;

export async function loadSpace(campus = CAMPUS): Promise<Space> {
    const base = spaceBase(campus);
    const [places, opening, rooms] = await Promise.all([
        fetchJson<Place[]>(`${base}/entities.json`),
        fetchJson<Record<string, OpeningRecord>>(`${DATA_RELEASE.base}/hours.json`),
        loadRoomIndex(),
    ]);
    const roomById = new Map(rooms.rooms.map(room => [room.id, room]));
    const joined = places.map(place => {
        if (place.routing?.type !== 'target' || !place.routing.id) {
            throw new Error(`地图实体缺少规范导航目标：${place.id}`);
        }
        const record = opening[place.id];
        const room = roomById.get(place.id);
        return { ...place,
            ...(room ? { names: [...new Set([...place.names, ...room.names])], seats: room.seats ?? undefined, room_kinds: room.kinds } : {}),
            ...(record ? { hours: record.hours, sources: [...new Set([...place.sources, ...(record.sources ?? [])])] } : {}) };
    });
    return { places: joined, byId: new Map(joined.map(p => [p.id, p])), published: places };
}

const routeNetworks = new WeakMap<Space, Promise<GraphData>>();
/** A route between mapped doors can use this graph even inside one building. */
export function loadNetwork(space: Space, campus = CAMPUS): Promise<GraphData> {
    let request = routeNetworks.get(space);
    if (!request) {
        request = fetchJson<GraphData>(`${spaceBase(campus)}/network.json`).then(network => {
            for (const place of space.places) {
                if (place.routing.type !== 'target' || !network.targets[place.routing.id]?.length) {
                    throw new Error(`地图实体缺少规范导航目标：${place.id}`);
                }
            }
            return network;
        }).catch(error => {
            routeNetworks.delete(space);
            throw error;
        });
        routeNetworks.set(space, request);
    }
    return request;
}



