// Outdoor routing ends at a published access point; a room's containment describes the rest of the destination.
import type { Place } from '@/map/model/space';
import { displayName } from '@/map/model/displayName';
import { roomLabel } from './names';

export const placeFloor = (place: Place) => place.floor ?? (place.kind === 'floor' ? place.id.slice(place.id.lastIndexOf('/') + 1) : undefined);
export const routeName = (place: Place, byId: ReadonlyMap<string, Place>) => place.kind === 'room' ? roomLabel(place.id) : displayName(place, byId);

/** The entity whose outdoor access was actually published, never an invented room entrance. */
export function routingPlace(place: Place, byId: ReadonlyMap<string, Place>): Place {
    const access = place.routing.type === 'target' ? byId.get(place.routing.id) : undefined;
    if (!access) throw new Error(`地图实体缺少导航接入点：${place.id}`);
    return access;
}

/** The building a place lies in; a room may route to its own door yet still belongs to one. */
export function buildingOf(place: Place, byId: ReadonlyMap<string, Place>): Place {
    for (let at: Place | undefined = place; at; at = at.parent ? byId.get(at.parent) : undefined)
        if (at.kind === 'building') return at;
    return routingPlace(place, byId);
}

export function routeLocation(place: Place, byId: ReadonlyMap<string, Place>): string {
    const floor = placeFloor(place);
    return place.kind === 'floor' && floor ? `${routeName(routingPlace(place, byId), byId)} ${floor} 层`
        : [floor ? `${floor} 层` : '', routeName(place, byId)].filter(Boolean).join(' · ');
}

export function routeContext(from: Place | undefined, to: Place, byId: ReadonlyMap<string, Place>) {
    const access = routingPlace(to, byId), floor = placeFloor(to);
    const withinBuilding = access.kind === 'building' && from !== undefined && buildingOf(from, byId).id === access.id;
    // A destination inside a building is entered on foot from its entrance whenever the route stops short of the room.
    const home = buildingOf(to, byId), indoorDestination = home.kind === 'building' && home.id !== to.id;
    const building = routeName(access, byId), location = routeLocation(to, byId), homeName = routeName(home, byId);
    return { access, withinBuilding, indoorDestination, building, floor, location,
        arrival: access.kind === 'building' ? `${building}入口` : building,
        entrance: indoorDestination ? `${homeName}入口` : null,
        continuation: indoorDestination ? `进入${homeName}后，前往${location}` : null,
        fromLocation: from ? routeLocation(from, byId) : null,
        viewUrl: `/map/?place=${encodeURIComponent(to.id)}${floor ? `&f=${encodeURIComponent(floor)}` : ''}` };
}

/** Where a trip starts or ends on the network: a bicycle is left at the entrance of the building a place lies in. */
export function routeEndpoint(place: Place, mode: 'walk' | 'bike', byId: ReadonlyMap<string, Place>): Place['routing'] {
    const home = buildingOf(place, byId);
    return mode === 'bike' && home.kind === 'building' && home.id !== place.id ? home.routing : place.routing;
}

/** Whether a route leaves the traveller at the building entrance with the destination still to be walked to inside. */
export const entersOnFoot = (context: ReturnType<typeof routeContext>, route: { maneuvers: readonly { room: boolean }[] }) =>
    context.indoorDestination && route.maneuvers.at(-1)?.room !== true;

/** Normal time formatting preserves sub-minute routes without turning zero outdoor travel into one minute. */
export const routeDuration = (seconds: number) => seconds < 60 ? '不到 1 分钟' : `${Math.ceil(seconds / 60)} 分钟`;
