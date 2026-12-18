import { Choice, Picker } from '@hicancan/linen-ui';
import { world as view } from '../../../design/strings.json';
// The map: pick a moment, unfold campus > building > floor > room. Free rooms, places and
// walking routes all live here; the address always says what is shown.
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { initialize as initializeRouting, Router, type Mode, type Route } from 'wayfind';
import type { Position } from 'geojson';
import { PRODUCT_CONFIG } from '@/world/product';
import type { Room, TeachingPeriod } from '@/world/facts';
import { SCHOOL_CALENDAR } from '@/world/config';
import { loadRoomDay, loadRoomIndex } from '@/world/data';
import { courseName, roomLabel, unplaced } from '@/world/names';
import { isClassroom, makeRoomReader, type RoomState } from '@/world/rooms';
import { durationText, hm, minutesOf, momentNow, momentText, parseMoment, WEEKDAYS, weekdayOf } from '@/world/time';
import { useUrl, useWide } from '@/app/useUrl';
import { useSource } from '@/app/useSource';
import { TextAction } from '@/ui/Controls';
import { Chevron, Cross, Magnifier } from '@/ui/Icons';
import { RoomTime } from '@/app/RoomTime';
import { Sheet } from '@/ui/Sheet';
import { recommendations } from '@/world/recommendations';
import { openingLabel, openingStatus } from '@/world/hours';
import { displayName } from '../world/displayName';
import { labelRule } from './model/labels';
import { loadNetwork, loadSpace, spaceBase, type Place, type Space } from '../world/space';
import { formLink } from '@/world/product';
import { CampusScene, type CampusModel, type RoomPaint, type SceneLabel, type WalkView } from './scene';
import { fetchJson } from '@/world/fetch';
import { holidayMap } from '@/world/events';
import { readAppearance } from '@/world/appearance';
import { orientationBall } from './ball';
import { entersOnFoot, routeContext, routeDuration, routeEndpoint } from '@/world/routes';
import '../campus.css';

/** A photo of a place, sent with where it is: its name, its id on the map and, where the map has one, its centre. */
const photoLink = (place: Place, name: string, within?: Place | null) => {
    const centre = place.centre ?? within?.centre;
    return formLink('place', { place: `${name} · ${place.id}`, ...(centre ? { position: `${centre[1].toFixed(6)},${centre[0].toFixed(6)}` } : {}) });
};
import './map.css';

const RULER_START = 7 * 60, RULER_END = 22 * 60;
const percent = (minutes: number) => `${((Math.max(RULER_START, Math.min(RULER_END, minutes)) - RULER_START) / (RULER_END - RULER_START) * 100).toFixed(2)}%`;
const metres = (m: number) => m < 1000 ? `${Math.round(m / 10) * 10} 米` : `${(m / 1000).toFixed(1)} 公里`;
const distance = (a: Position, b: Position) => {
    const t = Math.PI / 180;
    return Math.hypot((b[0]! - a[0]!) * t * Math.cos(a[1]! * t), (b[1]! - a[1]!) * t) * 6371000;
};

async function loadWorld() {
    const [space, { periods, rooms }] = await Promise.all([loadSpace(), loadRoomIndex()]);
    const teach = space.byId.get(PRODUCT_CONFIG.CAMPUS.opens)?.centre;
    if (!teach) throw new Error(`the map data has no ${PRODUCT_CONFIG.CAMPUS.opens}`);
    const placed = rooms.filter(room => !unplaced(room.id));
    return { space, teach, rooms: placed, roomById: new Map(placed.map(room => [room.id, room])), periods,
        holidays: holidayMap(SCHOOL_CALENDAR), read: makeRoomReader(periods) };
}
const loadModel = () => fetchJson<CampusModel>(`${spaceBase()}/model.json`);

const buildingOfPlace = (space: Space, place: Place | undefined): Place | null => {
    let current = place;
    while (current && current.kind !== 'building') current = current.parent ? space.byId.get(current.parent) : undefined;
    return current ?? null;
};

/** A small mark for the kind of place, drawn like the site's other line icons. */
function placeIcon(category: string | null | undefined) {
    const kind = category ?? '';
    if (kind.includes('食堂') || kind.includes('餐')) return <svg viewBox="0 0 24 24"><path d="M5 11h14a7 7 0 0 1-14 0zM8 3v4M12 3v4M16 3v4" /></svg>;
    if (kind.includes('超市') || kind.includes('便利') || kind.includes('店')) return <svg viewBox="0 0 24 24"><path d="M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2" /></svg>;
    if (kind.includes('图书') || kind.includes('阅览')) return <svg viewBox="0 0 24 24"><path d="M4 5h6a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H4zM20 5h-6a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h6z" /></svg>;
    if (kind.includes('运动') || kind.includes('体育') || kind.includes('场')) return <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" /><path d="M4 12h16M12 4c3 3 3 13 0 16M12 4c-3 3-3 13 0 16" /></svg>;
    return <svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></svg>;
}

export default function MapApp() {
    const { params, set } = useUrl();
    const wide = useWide();
    const campus = useSource(loadWorld);
    const world = campus.state === 'available' ? campus.value : null;
    const geometry = useSource(loadModel);
    const model = geometry.state === 'available' ? geometry.value : null;
    const canvas = useRef<HTMLDivElement>(null);
    const labels = useRef<HTMLDivElement>(null);
    const ball = useRef<{ x: number; y: number; moved: boolean } | null>(null);
    const dragged = useRef(false);
    const [scene, setScene] = useState<CampusScene | null>(null);
    const [now] = useState(momentNow);
    const moment = useMemo(() => parseMoment(params.get('t'), now), [now, params]);
    const isNow = !params.get('t');
    const placeId = params.get('place');
    const navId = params.get('nav');
    const floorParam = Number(params.get('f')) || null;
    const pitch = params.get('tilt') === '0' ? 0 : 52;
    const occupancy = useSource(loadRoomDay, moment.date);
    const day = occupancy.state === 'available' && occupancy.value?.date === moment.date ? occupancy.value : null;
    const [me, setMe] = useState<Position | null>(null);
    const origin = params.get('from') ?? '';
    const mode: Mode = params.get('mode') === 'bike' ? 'bike' : 'walk';
    const [chosen, setChosen] = useState(0);
    const [walk, setWalk] = useState<WalkView | null>(null);
    const [walkStarting, setWalkStarting] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);
    const [snap, setSnap] = useState(0);
    const [peek, setPeek] = useState<number | null>(null);
    const [campusOpen, setCampusOpen] = useState(false);
    const [viewsOpen, setViewsOpen] = useState(false);
    const [appearance, setLook] = useState(readAppearance);
    const [closed, setClosed] = useState(false);
    const [needle, setNeedle] = useState(0);
    // Once per browser, when the map first shows: the ball turns the map a little and back, and says what it does.
    const [hinting, setHinting] = useState(false);
    useEffect(() => {
        if (!scene) return;
        try { if (localStorage.getItem('studev_ball_hinted')) return; localStorage.setItem('studev_ball_hinted', '1'); } catch { return; }
        const start = scene.map.getBearing();
        const timers = [
            window.setTimeout(() => { setHinting(true); scene.map.easeTo({ bearing: start + 14, duration: 650, essential: true }); }, 900),
            window.setTimeout(() => scene.map.easeTo({ bearing: start, duration: 650, essential: true }), 1600),
            window.setTimeout(() => setHinting(false), 5200),
        ];
        return () => timers.forEach(window.clearTimeout);
    }, [scene]);

    useEffect(() => {
        const observer = new MutationObserver(() => setLook(readAppearance()));
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-appearance'] });
        return () => observer.disconnect();
    }, []);
    useEffect(() => { scene?.resize(); }, [closed, scene]);

    /* Scene lifecycle. */
    const [sceneFailed, setSceneFailed] = useState(false);
    const [sceneAttempt, setSceneAttempt] = useState(0);
    const [labelsUnavailable, setLabelsUnavailable] = useState(false);
    const entered = useRef<string | null>(null);
    const handlers = useRef({ onBuilding: (_: string) => {}, onRoom: (_: string) => {}, onPlace: (_: string) => {}, onEmpty: () => {}, onView: () => {}, onWalk: (_: WalkView | null) => {} });
    useEffect(() => {
        if (!world || !model || !canvas.current || !labels.current) return;
        let cancelled = false;
        const { teach } = world;
        const instance = new CampusScene(canvas.current, labels.current, `${spaceBase()}/twin`, model, [teach[0]! + .0006, teach[1]! - .0002], pitch, {
            onBuilding: id => handlers.current.onBuilding(id), onRoom: id => handlers.current.onRoom(id),
            onPlace: id => handlers.current.onPlace(id), onEmpty: () => handlers.current.onEmpty(), onView: () => handlers.current.onView(), onWalk: walk => handlers.current.onWalk(walk),
            onLabelsUnavailable: setLabelsUnavailable,
            onFail: error => {
                console.error('校园三维地图加载失败', error);
                setSceneFailed(true);
            },
        });
        instance.whenReady(() => { if (!cancelled) setScene(instance); });
        // The page's bulk downloads for later (the search index) wait for `studev:settled`: the opening view in full detail.
        instance.whenSettled(() => { if (!cancelled) window.dispatchEvent(new Event('studev:settled')); });
        instance.offerWalking(() => loadNetwork(world.space).then(network => ({ entities: world.space.published, model, network })));
        return () => { cancelled = true; instance.destroy(); entered.current = null; setScene(null); };
    }, [world, model, sceneAttempt]); // eslint-disable-line react-hooks/exhaustive-deps

    /* What is selected. */
    const selected = placeId ? world?.space.byId.get(placeId) : undefined;
    const openBuilding = world && selected ? buildingOfPlace(world.space, selected) : null;
    const pickedRoom = selected?.kind === 'room' ? selected : null;
    const bId = openBuilding?.id ?? null;
    const roomsInBuilding = useMemo(() => world && bId ? world.rooms.filter(room => `${room.campus}/${room.building}` === bId && isClassroom(room)) : [], [bId, world]);
    const stateOf = useCallback((id: string): RoomState | null => world ? world.read(day, id, moment.min) : null, [day, moment.min, world]);
    // The room list can open a floor before the renderer is ready. The model adds floors without classrooms.
    const floors = useMemo(() => {
        const levels = new Set(roomsInBuilding.filter(room => room.floor).map(room => Number(room.floor)));
        if (bId && model) for (const [id, floor] of Object.entries(model.floors)) {
            if (id.startsWith(`${bId}/`)) levels.add(floor.level);
        }
        return [...levels].sort((a, b) => a - b);
    }, [bId, model, roomsInBuilding]);
    const teaching = roomsInBuilding.length > 0 || floors.length > 0;
    const bestFloor = useMemo(() => {
        if (!floors.length) return null;
        let best = floors[0]!, most = -1;
        for (const level of floors) {
            const free = roomsInBuilding.filter(room => Number(room.floor) === level && day && !stateOf(room.id)?.busy).length;
            if (free > most) { most = free; best = level; }
        }
        return best;
    }, [floors, roomsInBuilding, stateOf]);
    const floor = pickedRoom?.floor ? Number(pickedRoom.floor) : floorParam && floors.includes(floorParam) ? floorParam : bestFloor;

    /* Free counts and tints, redrawn only when occupancy can change. */
    const freeBy = useMemo(() => {
        const counts = new Map<string, { free: number; total: number }>();
        if (!world) return counts;
        for (const room of world.rooms) {
            if (!isClassroom(room)) continue;
            const key = `${room.campus}/${room.building}`;
            const row = counts.get(key) ?? { free: 0, total: 0 };
            row.total++;
            if (day && !world.read(day, room.id, moment.min).busy) row.free++;
            counts.set(key, row);
        }
        return counts;
    }, [day, moment.min, world]);
    useEffect(() => {
        if (!scene || !day) return;
        scene.setCounts(new Map([...freeBy].map(([id, row]) => [id, row.free])));
    }, [day, freeBy, scene]);
    useEffect(() => { scene?.setMoment(moment.date, moment.min, appearance === 'dark'); }, [appearance, moment.date, moment.min, scene]);
    // Every classroom's state at the shown moment: the twin lights the windows of rooms in use.
    // A date without occupancy data lights nothing rather than keeping another day's windows.
    useEffect(() => {
        if (!scene || !world) return;
        scene.setRoomStates(day ? new Map(world.rooms.filter(isClassroom).map(room => [room.id, world.read(day, room.id, moment.min).busy ? 'busy' as const : 'free' as const])) : new Map());
    }, [day, moment.min, scene, world]);

    /* Labels. */
    useEffect(() => {
        if (!scene || !world || !model) return;
        const out: SceneLabel[] = [];
        for (const building of model.buildings) {
            const place = world.space.byId.get(building.id);
            const name = place?.names[0];
            const at = scene.centreOf(building.id);
            if (!name || !at) continue;
            const teaching = freeBy.has(building.id), rule = labelRule(place!, world.space.byId, teaching)!;
            out.push({ id: building.id, text: name, ...(teaching && day ? { count: freeBy.get(building.id)!.free } : {}), at, height: building.height, ...rule, className: teaching ? 'teach' : rule.priority > 1 ? 'minor' : '' });
        }
        for (const place of world.space.places) {
            if (out.some(label => label.id === place.id)) continue; // a modelled building's label stands on its roof
            const rule = place.centre && place.names[0] ? labelRule(place, world.space.byId) : null;
            if (rule) out.push({ id: place.id, text: place.names[0]!, at: place.centre!, height: 0, ...rule, className: 'minor place' });
        }
        scene.setLabels(out);
        if (day) scene.setCounts(new Map([...freeBy].map(([id, row]) => [id, row.free])));
    }, [scene, world, model, Boolean(day)]); // eslint-disable-line react-hooks/exhaustive-deps

    /* Open the selected building, or fly to the selected place. */
    const padding = useMemo(() => wide ? { top: 60, bottom: 60, left: 50, right: 70 } : { top: 70, bottom: 272, left: 28, right: 64 }, [wide]);
    /** A floor's rooms coloured by the shown moment; the picked room stands out. */
    const paintsOf = useCallback((building: string, level: number, picked: string | undefined): RoomPaint[] => {
        if (!world || !scene) return [];
        return scene.roomsOf(building, level).map(({ id }) => {
            const room = world.roomById.get(id);
            const place = world.space.byId.get(id);
            const classroom = room && isClassroom(room);
            const title = (place as Place & { title?: string } | undefined)?.title;
            return { id, tier: id === picked ? 'picked' : classroom && day ? world.read(day, id, moment.min).tier : 'other', label: title ?? place?.names[0] ?? id.slice(id.lastIndexOf('-') + 1), named: Boolean(title) };
        });
    }, [day, moment.min, scene, world]);
    const paints = useCallback(() => bId && floor !== null ? paintsOf(bId, floor, pickedRoom?.id) : [], [bId, floor, paintsOf, pickedRoom?.id]);
    useEffect(() => {
        if (!scene || !world || navId || walk) return;
        const first = entered.current === null;
        if (bId && floor !== null && scene.hasFloor(bId, floor)) {
            const key = `${bId}/${floor}/${pickedRoom?.id ?? ''}`;
            if (entered.current !== key) {
                const rooms = scene.roomsOf(bId, floor);
                const focus = pickedRoom ? rooms.filter(room => room.id === pickedRoom.id) : rooms;
                scene.enter(bId, floor, paints(), padding, pitch, focus.map(room => room.geometry), first);
                entered.current = key;
            } else scene.paintRooms(paints());
        } else {
            if (entered.current) scene.exit();
            entered.current = '';
            const at = selected?.centre ?? (bId ? scene.centreOf(bId) : null);
            if (at) scene.focusPoint(at, padding, first);
        }
    }, [bId, floor, navId, padding, paints, pickedRoom, pitch, scene, selected, walk, world]);
    // At eye height the floor shown is the one under the feet, opened as soon as the body stands on it.
    const walkFloor = walk?.floor ? `${walk.floor.building}/${walk.floor.level}` : walk ? 'outdoors' : null;
    useEffect(() => {
        if (!scene || !walk || !walkFloor) return;
        if (walk.floor && scene.hasFloor(walk.floor.building, walk.floor.level)) {
            const key = `walk:${walkFloor}`;
            if (entered.current !== key) scene.enter(walk.floor.building, walk.floor.level, paintsOf(walk.floor.building, walk.floor.level, undefined), padding, pitch, null, false);
            entered.current = key;
        } else if (entered.current) { scene.exit(); entered.current = ''; }
    }, [walkFloor]); // eslint-disable-line react-hooks/exhaustive-deps

    /* Routes. */
    const destination = navId ? world?.space.byId.get(navId) : undefined;
    const routeInfo = useMemo(() => world && destination ? routeContext(origin ? world.space.byId.get(origin) : undefined, destination, world.space.byId, mode) : null, [destination, origin, world, mode]);
    const routeSpace = routeInfo?.needsRoute ? world?.space : undefined;
    const [routing, setRouting] = useState<Router | 'unavailable' | null>(null);
    useEffect(() => {
        if (!routeSpace) return;
        let active = true;
        let router: Router | undefined;
        void Promise.all([loadNetwork(routeSpace), initializeRouting()]).then(([network]) => {
            if (!active) return;
            router = new Router(network);
            setRouting(router);
        }).catch(() => { if (active) setRouting('unavailable'); });
        return () => { active = false; router?.free(); setRouting(null); };
    }, [routeSpace]);
    const planned = useMemo<{ routes: Route[]; notice: string | null }>(() => {
        if (!destination || !world || !routeInfo?.needsRoute) return { routes: [], notice: null };
        const start = origin ? world.space.byId.get(origin) : undefined;
        const from = start ? routeEndpoint(start, mode, world.space.byId) : origin ? undefined : me ? { position: me as [number, number], level: 0 } : null;
        if (!from) return { routes: [], notice: origin ? '没有找到出发地。' : null };
        if (!routing || routing === 'unavailable') return { routes: [], notice: routing ? '暂时无法规划路线。' : null };
        try {
            const answer = routing.route({ origin: from, destination: routeEndpoint(destination, mode, world.space.byId), mode, avoid_steps: false, max_snap_distance_m: 100, alternatives: 3 });
            return { routes: answer.routes, notice: answer.routes.length ? null : '没有找到路线。' };
        } catch {
            return { routes: [], notice: origin ? '没有找到路线。' : '当前位置离校园道路较远，请选择出发地。' };
        }
    }, [destination, me, mode, origin, routeInfo, routing, world]);
    const routes = planned.routes;
    useEffect(() => { setChosen(0); setNotice(planned.notice); }, [planned]);
    useEffect(() => {
        if (!scene) return;
        scene.showRoutes(routes.map(route => route.path), chosen, wide ? { top: 80, bottom: 80, left: 80, right: 80 } : { top: 70, bottom: 330, left: 50, right: 50 }, pitch);
    }, [chosen, navId, pitch, routes, scene, wide]);
    // A route that ends inside a building opens the floor it arrives on, so the walk up to the door can be seen.
    useEffect(() => {
        if (!scene || !navId || walk) return;
        const path = routes[chosen]?.path, end = path?.[path.length - 1];
        if (end && end.level > 0 && end.building && scene.hasFloor(end.building, end.level)) {
            const key = `nav:${end.building}/${end.level}`;
            if (entered.current !== key) scene.enter(end.building, end.level, paintsOf(end.building, end.level, navId), padding, pitch, null, false);
            else scene.paintRooms(paintsOf(end.building, end.level, navId));
            entered.current = key;
        } else if (entered.current) { scene.exit(); entered.current = ''; }
    }, [chosen, navId, padding, paintsOf, pitch, routes, scene, walk]);

    const locate = useCallback(() => {
        if (!navigator.geolocation) { setNotice('当前浏览器不支持定位，请选择出发地。'); return; }
        navigator.geolocation.getCurrentPosition(
            position => setMe([position.coords.longitude, position.coords.latitude]),
            () => setNotice('没有拿到你的位置：请允许定位，或选一个出发地。'),
            { enableHighAccuracy: true, timeout: 10000 },
        );
    }, []);
    useEffect(() => { if (me) scene?.setMe(me); }, [me, scene]);
    useEffect(() => { if (navId && !me && !origin) locate(); }, [locate, me, navId, origin]);

    // A place and a route are separate destinations. Time and camera settings belong to both.
    const showPlace = (place: string | null, f: string | number | null = null, push = true) =>
        set({ place, f, nav: null, from: null, mode: null }, { push });
    const planTo = (nav: string) => set({ nav, from: null, mode: null, place: null, f: null }, { push: true });
    const pick = (id: string) => { showPlace(id); setSnap(0); };

    /* Handlers read current state through a ref so the scene never needs rebuilding. */
    handlers.current = {
        onBuilding: pick,
        onRoom: id => { showPlace(id); setSnap(1); },
        onPlace: pick,
        onEmpty: () => { if (placeId || navId) showPlace(null); setSnap(0); },
        onView: () => { if (scene) setNeedle(scene.map.getBearing() * 1e3 + scene.map.getPitch()); },
        onWalk: next => { if (next && !walk) setClosed(true); setWalk(next); }, // at eye height the whole screen is the view
    };
    const setMoment = (date: string, min: number) => { set(date === now.date && min === now.min ? { t: null } : { t: momentText({ date, min }) }); };

    /* Lists. */
    const freeRooms = useMemo(() => {
        if (!world || !day) return [];
        return world.rooms.filter(isClassroom).map(room => ({ room, state: world.read(day, room.id, moment.min) })).filter(item => !item.state.busy);
    }, [day, moment.min, world]);
    const distanceTo = useCallback((room: Room) => {
        if (!me || !world) return null;
        const at = world.space.byId.get(`${room.campus}/${room.building}`)?.centre;
        return at ? metres(distance(me, at)) : null;
    }, [me, world]);
    const roomRows = (items: { room: Room; state: RoomState }[]) => items.map(({ room, state }) => {
        const away = distanceTo(room);
        return <button key={room.id} className="rrow" onClick={() => handlers.current.onRoom(room.id)}>
            <span className={`sw ${state.tier}`} />
            <span className="m"><span className="a">{roomLabel(room.id)}</span><span className="b">{room.seats ? `${room.seats} 座` : '座位未知'}{away ? ` · 直线约 ${away}` : ''}</span></span>
            <span className="r">{state.minutes ? `到 ${hm(state.until)}` : '今天没课了'}</span>
        </button>;
    });

    useEffect(() => { if (placeId || navId) setClosed(false); }, [placeId, navId]);

    /* Sheet on phones. */
    const base = navId ? 300 : pickedRoom ? 430 : placeId ? (teaching ? 230 : 260) : 190;
    const sheetPeek = peek !== null ? `${peek}px` : snap === 2 ? '100%' : snap === 1 ? `max(${base}px, 56dvh)` : `${base}px`;
    const drag = useRef<{ y: number; start: number } | null>(null);
    const gripDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        drag.current = { y: event.clientY, start: event.currentTarget.parentElement!.getBoundingClientRect().height };
        event.currentTarget.setPointerCapture(event.pointerId);
    };
    const gripMove = (event: ReactPointerEvent) => { if (drag.current) setPeek(Math.max(150, drag.current.start + drag.current.y - event.clientY)); };
    const gripUp = (event: ReactPointerEvent) => {
        if (!drag.current) return;
        const moved = drag.current.y - event.clientY;
        setPeek(null);
        setSnap(Math.abs(moved) < 6 ? (snap ? 0 : 1) : moved > 0 ? Math.min(2, snap + 1) : Math.max(0, snap - 1));
        drag.current = null;
    };

    /* Panels. */
    const at = { day: weekdayOf(moment.date), hour: Math.floor(moment.min / 60), minute: moment.min % 60 };
    const unknownDay = <>
        <span>{view.roomDayUnknown}</span>
        {occupancy.state === 'unavailable' && <TextAction refresh onClick={occupancy.retry}>重试</TextAction>}
    </>;
    let body = null;
    if (world && destination && routeInfo) {
        const route = routes[chosen] ?? routes[0];
        const name = destination.kind === 'room' ? roomLabel(destination.id) : displayName(destination, world.space.byId);
        const entry = route ? entersOnFoot(routeInfo, route) : routeInfo.indoorDestination && routeInfo.access.kind === 'building';
        const arrival = entry ? routeInfo.entrance! : routeInfo.arrival;
        body = <>
            <div className="card-h top"><h2>{routeInfo.samePlace ? '起点和终点相同' : routeInfo.withinBuilding ? `同在${routeInfo.building}` : route ? `${mode === 'walk' ? '步行' : '骑行'} ${routeDuration(route.duration_s)} · ${metres(route.distance_m)}` : name}</h2></div>
            <div className="meta">{routeInfo.samePlace ? routeInfo.location : routeInfo.withinBuilding ? `${routeInfo.fromLocation} → ${routeInfo.location}` : `到 ${arrival}`}</div>
            {routeInfo.needsRoute && routeInfo.indoorDestination && <div className="meta">目的地：{routeInfo.location}</div>}
            <div className="from">从
                <Picker name="origin" label="出发地" selected={origin} searchLabel="搜索出发地" empty="没有匹配的地点" closeLabel="关闭"
                    options={[
                        { key: '', label: '我的位置' },
                        ...(origin && world.space.byId.get(origin) && !['building', 'place'].includes(world.space.byId.get(origin)!.kind)
                            ? [{ key: origin, label: routeInfo.fromLocation ?? roomLabel(origin) }] : []),
                        ...world.space.places.filter(place => (place.kind === 'building' || place.kind === 'place') && place.id !== destination.id && place.names[0])
                            .map(place => ({ key: place.id, label: place.names[0]!, keywords: place.names.join(' ') })),
                    ]}
                    onSelect={from => set({ from: from || null }, { push: true })} />
            </div>
            {(routeInfo.needsRoute || routeInfo.indoorWalk) && <Choice label="出行方式" selected={mode}
                items={[{ key: 'walk', label: '步行' }, { key: 'bike', label: '骑行' }]}
                onSelect={item => set({ mode: item === 'bike' ? item : null })} />}
            {routeInfo.needsRoute && routes.length > 1 && routes.map((item, index) => <button key={index} className={`occ ${index === chosen ? 'cur' : ''}`} onClick={() => setChosen(index)}><span className="tm">{routeDuration(item.duration_s)}</span><span className="nm">{metres(item.distance_m)}<small>经 {item.via}</small></span></button>)}
            {routeInfo.needsRoute && route && <ol className="steps">{route.maneuvers.map((step, index) => <li key={index}>{step.type === 'arrive' && (entry || routeInfo.access.kind === 'building') ? `到达${arrival}` : step.instruction}</li>)}{entry && <li>{routeInfo.continuation}</li>}</ol>}
            {(routeInfo.withinBuilding || routeInfo.indoorDestination) && <div className="btns">
                <button className="btn" onClick={() => showPlace(destination.id, routeInfo.floor)}>查看楼层</button>
            </div>}
            {routeInfo.needsRoute && !route && !notice && <p className="msum">{origin || me ? '正在规划路线…' : '正在找你的位置…'}</p>}
        </>;
    } else if (world && pickedRoom && bId) {
        const room = world.roomById.get(pickedRoom.id);
        const state = room && isClassroom(room) ? stateOf(pickedRoom.id) : null;
        const title = (pickedRoom as Place & { title?: string }).title;
        const roomName = title ? `${title} ${pickedRoom.names[0]}` : roomLabel(pickedRoom.id);
        body = <>
            <div className="card-h top"><h2>{roomName}</h2></div>
            <div className="meta">{openBuilding?.names[0]} {floor} 层{room?.seats ? ` · ${room.seats} 座` : ''}{room?.kinds[0] ? ` · ${room.kinds[0].replace(/^(仙林|三牌楼|锁金)/, '')}` : ''}</div>
            {state && (!day ? <div className="msum">{unknownDay}</div> : state.busy ? <div className="state busy"><b>{state.current ? '上课中' : '有人用'}</b>，到 {hm(state.until)}</div> : <div className="state"><b>空闲</b>{state.minutes ? `到 ${hm(state.until)}，还有 ${durationText(state.minutes)}` : '，今天没课了'}</div>)}
            {state && day && <PeriodStrip periods={world.periods} state={state} min={moment.min} />}
            <div className="btns">
                {state && <a className="btn" href={`/?who=room:${encodeURI(pickedRoom.id)}&scale=week&t=${moment.date}`}>这间的课表</a>}
                <button className="btn go" onClick={() => planTo(pickedRoom.id)}>去这里</button>
            </div>
            <a className="kv" href={photoLink(pickedRoom, roomName, openBuilding)}><span className="v">给这里拍张照<small>门牌、入口拍清楚，大家更好找</small></span><Chevron /></a>
            {state?.occupants.map(occupant => <a key={occupant.id} className={`occ ${occupant === state.current ? 'cur' : ''}`} href={`/?who=course:${encodeURI(courseName(occupant.course))}&scale=week`}><span className="tm">{hm(occupant.start)}–{hm(occupant.end)}</span><span className="nm">{courseName(occupant.course)}{occupant.kind === 'exam' ? ' · 考试' : ''}<small>{occupant.teachers.join(' ')}{occupant.classes.length ? ` · ${occupant.classes.slice(0, 2).join(' ')}${occupant.classes.length > 2 ? ' 等' : ''}` : ''}</small></span></a>)}
            {state && day && !state.occupants.length && <div className="empty small">今天没有排课</div>}
        </>;
    } else if (world && openBuilding && teaching) {
        const inFloor = roomsInBuilding.filter(room => floor === null || Number(room.floor) === floor);
        const free = inFloor.map(room => ({ room, state: stateOf(room.id)! })).filter(item => day && !item.state.busy).sort((a, b) => b.state.minutes - a.state.minutes);
        const named = model?.floors[`${openBuilding.id}/${floor}`]?.rooms.map(({ id }) => world.space.byId.get(id)).filter((place): place is Place => Boolean(place)) ?? [];
        body = <>
            <div className="card-h top"><h2>{openBuilding.names[0]}{floor !== null ? ` ${floor} 层` : ''}</h2></div>
            <a className="kv" href={`/search/?within=${encodeURIComponent(openBuilding.id)}`}><span className="v">整栋楼的安排</span><Chevron /></a>
            <div className="msum">{inFloor.length ? day ? <><b>{free.length}</b> / {inFloor.length} 间空闲{floor !== null ? ` · 全楼 ${freeBy.get(openBuilding.id)?.free ?? 0} 间` : ''}</> : unknownDay : '楼层布局'}</div>
            {inFloor.length > 0 ? roomRows(free) : named.map(place => <button key={place.id} className="rrow" onClick={() => handlers.current.onRoom(place.id)}><span className="m"><span className="a">{(place as Place & { title?: string }).title ?? place.names[0]}</span><span className="b">{place.names[0]}</span></span></button>)}
            {day && inFloor.length > 0 && !free.length && <div className="empty">这一层此刻没有空教室</div>}
        </>;
    } else if (world && selected) {
        const status = selected.hours ? openingStatus(selected.hours, at) : null;
        body = <>
            <div className="card-h top"><h2>{displayName(selected, world.space.byId)}</h2></div>
            <div className="meta">{selected.category ?? ''}</div>
            {status && status.state !== 'unknown' && <div className="state"><b className={status.state === 'closed' ? 'off' : ''}>{openingLabel[status.state]}</b> · {moment.date === now.date ? '今日' : WEEKDAYS[at.day]} {status.today}</div>}
            <div className="btns"><button className="btn go" onClick={() => planTo(selected.id)}>去这里</button></div>
            <a className="kv" href={`/search/?within=${encodeURIComponent(selected.id)}`}><span className="v">这里的一切</span><Chevron /></a>
            <a className="kv" href={photoLink(selected, displayName(selected, world.space.byId))}><span className="v">给这里拍张照<small>楼门、入口、店面，大家更好找</small></span><Chevron /></a>
            {selected.hours && <div className="hours">{Array.from({ length: 7 }, (_, index) => <div key={index}><span>{WEEKDAYS[index + 1]}</span><span>{selected.hours!.week[String(index + 1)]?.map(range => range.join('–')).join('、') || '不开放'}</span></div>)}</div>}
        </>;
    } else if (world) {
        // The moment on the ruler decides what is worth going to; rooms are one kind of place among them.
        body = <>
            <div className="msum">此刻可以去</div>
            {recommendations(world.space.places, at, (me as [number, number] | null) ?? world.space.byId.get(PRODUCT_CONFIG.CAMPUS.id)!.centre!).map(({ place, distance, status }) => (
                <button key={place.id} className="rrow" onClick={() => showPlace(place.id)}>
                    <i className="rrow-icon" aria-hidden="true">{placeIcon(place.category)}</i>
                    <span className="m"><span className="a">{displayName(place, world.space.byId)}</span><span className="b">{status.state !== 'unknown' && <span className={`open-dot ${status.state}`}>{openingLabel[status.state]}</span>}{[place.category, me ? metres(distance) : null].filter(Boolean).join(' · ')}</span></span>
                    <Chevron />
                </button>
            ))}
            {day ? <a className="kv" href={`/search/?scope=room${isNow ? '' : `&t=${momentText(moment)}`}`}><span className="v">{freeRooms.length} 间空教室</span><Chevron /></a> : <div className="msum">{unknownDay}</div>}
        </>;
    }
    const holiday = world?.holidays.get(moment.date);
    const retryScene = () => {
        setSceneFailed(false);
        setLabelsUnavailable(false);
        setHinting(false);
        setWalk(null);
        setSceneAttempt(n => n + 1);
    };

    const ballDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        ball.current = { x: event.clientX, y: event.clientY, moved: false };
    };
    const ballMove = (event: ReactPointerEvent) => {
        const from = ball.current;
        if (!from || !scene) return;
        const [dx, dy] = [event.clientX - from.x, event.clientY - from.y];
        if (!from.moved && Math.hypot(dx, dy) < 4) return;
        scene.steer(dx * .9, -dy * .5);
        ball.current = { x: event.clientX, y: event.clientY, moved: true };
    };
    const ballUp = () => {
        if (ball.current?.moved && scene) { dragged.current = true; set({ tilt: scene.map.getPitch() > 4 ? null : 0 }); }
        ball.current = null;
    };
    const ballClick = () => {
        if (dragged.current) { dragged.current = false; return; }
        if (scene) set({ tilt: scene.square() ? null : 0 });
    };

    async function startWalking() {
        if (!scene || walkStarting) return;
        setNotice(null);
        setWalkStarting(true);
        try {
            if (!await scene.walkHere()) setNotice('这附近没有能站的路，换个地方再走进去。');
        } catch {
            setNotice('这里暂时走不进去，请稍后再试。');
        } finally {
            setWalkStarting(false);
        }
    }

    return (
        <div className={`sd mapview ${closed ? 'sheet-closed' : ''}`} style={{ '--peek': sheetPeek } as React.CSSProperties}>
            <div className="canvas" ref={canvas} aria-label="校园模型" />
            <div className="labels" ref={labels} />
            <div className="mapui">
                <a className="searchpill" href="/search/?scope=place"><Magnifier /><span>搜地点或教室</span></a>
                <button className="campus" onClick={() => setCampusOpen(true)}>仙林</button>
                <div className="camctl">
                    <button className={`ball ${hinting ? 'hinting' : ''}`} aria-label="拖动旋转，点按回正" title="拖动旋转，点按回正" onPointerDown={ballDown} onPointerMove={ballMove} onPointerUp={ballUp} onPointerCancel={ballUp} onClick={ballClick}>
                        {(() => {
                            const ball = orientationBall(scene?.map.getBearing() ?? -24, scene?.map.getPitch() ?? 52);
                            return <svg viewBox="-22 -22 44 44" data-needle={needle} aria-hidden="true">
                                <defs>
                                    <radialGradient id="ball-shade" cx="35%" cy="30%" r="75%"><stop className="ball-light" offset="0" /><stop className="ball-dark" offset="1" /></radialGradient>
                                    <radialGradient id="ball-gloss" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#fff" stopOpacity=".85" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
                                </defs>
                                <g className="ball-turn"><path d="M-19.5 -6A20 20 0 0 0 -19.5 6" /><path d="M-21.6 3.4L-19.5 6L-17 4.2" /><path d="M19.5 6A20 20 0 0 0 19.5 -6" /><path d="M21.6 -3.4L19.5 -6L17 -4.2" /></g>
                                <circle className="ball-body" r="15" fill="url(#ball-shade)" />
                                <ellipse className="ball-gloss" cx="-5" cy="-6.5" rx="7" ry="5" fill="url(#ball-gloss)" transform="rotate(-30 -5 -6.5)" />
                                <path className="ball-ring" d={ball.ring} />
                                <path className="ball-north" d={ball.north} />
                            </svg>;
                        })()}
                    </button>
                    {walk ? <div className="walkctl">
                        <button aria-label="上楼" title="上楼（E）" onClick={() => scene?.stepFloor(1)}><svg viewBox="0 0 24 24"><path d="M6 14l6-6 6 6" /></svg></button>
                        <span>{walk.floor ? `${walk.floor.level}F` : '室外'}</span>
                        <button aria-label="下楼" title="下楼（Q）" onClick={() => scene?.stepFloor(-1)}><svg viewBox="0 0 24 24"><path d="M6 10l6 6 6-6" /></svg></button>
                        <button aria-label="回到地图" title="回到地图" className="rise" onClick={() => scene?.rise()}><svg viewBox="0 0 24 24"><path d="M4 9l8-5 8 5v10H4z" /><path d="M9 19v-6h6v6" /></svg></button>
                    </div> : <button className="tilt" aria-label="走进去" title={scene ? '降到人眼高度，用 WASD 或摇杆走' : '校园地图正在加载'} disabled={!scene || walkStarting} aria-busy={walkStarting} onClick={startWalking}><svg viewBox="0 0 24 24"><circle cx="12" cy="4.5" r="2" /><path d="M12 7.5v6M8.5 10.5l3.5-2 3.5 2M12 13.5l-3 6M12 13.5l3 6" /></svg></button>}
                    {!walk && floors.length > 0 && <div className="floors">{[...floors].reverse().map(level => {
                        const free = roomsInBuilding.some(room => Number(room.floor) === level && day && !stateOf(room.id)?.busy);
                        return <button key={level} aria-pressed={level === floor} onClick={() => showPlace(bId, level, false)}>{level}{free && <i />}</button>;
                    })}</div>}
                    <button className="tilt" aria-label={view.modeLabel} title={view.modeLabel} onClick={() => setViewsOpen(true)}>
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5" /></svg>
                    </button>
                    <button className="tilt" aria-label="我的位置" onClick={locate}><svg viewBox="0 0 24 24" className="target"><circle cx="12" cy="12" r="3" /><circle cx="12" cy="12" r="7.5" /><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22" /></svg></button>
                </div>
                {hinting && <div className="ball-tip" role="status">拖动小球旋转视角 · 点按回正<br />{matchMedia('(pointer: coarse)').matches ? '双指也能旋转，上下滑动调俯仰' : '也可以按住右键拖动地图'}</div>}
            </div>
            {walk?.stick && <div className="stick" aria-hidden="true" style={{ left: walk.stick.origin[0], top: walk.stick.origin[1] }}><i style={{ transform: `translate(${walk.stick.point[0] - walk.stick.origin[0]}px,${walk.stick.point[1] - walk.stick.origin[1]}px)` }} /></div>}
            {walk?.passage && <div className="passage" role="status">{walk.passage === 'stairs' ? '走楼梯' : walk.passage === 'lift' ? '乘电梯' : walk.passage === 'blocked' ? '前面过不去' : '穿过门'}</div>}
            {closed && <button className="sheetopen" onClick={() => { setClosed(false); setSnap(0); }}><b>{hm(moment.min)}</b></button>}
            <section className={`msheet ${peek !== null ? 'drag' : ''}`} hidden={closed}>
                <div className="grip" onPointerDown={gripDown} onPointerMove={gripMove} onPointerUp={gripUp} onPointerCancel={gripUp} />
                <div className="rulerbox">
                    <RoomTime moment={moment} now={now} holiday={holiday} onChange={setMoment}
                        onClose={() => { showPlace(null); setSnap(0); setClosed(true); }} />
                    {world && <Ruler periods={world.periods} date={moment.date} min={moment.min} now={now} onChange={min => setMoment(moment.date, min)} />}
                </div>
                <div className="mbody">
                    {campus.state === 'unavailable' ? <div className="empty" role="alert">
                        <p>校园地点和教室数据暂时无法加载。</p><TextAction refresh onClick={campus.retry}>重试</TextAction>
                    </div> : !world ? <div className="msum">正在打开校园…</div> : <>
                        {(geometry.state === 'unavailable' || sceneFailed) ? <div className="map-issue" role="alert">
                            {scene ? '三维地图显示不完整。' : '三维地图暂时无法加载。'}
                            <TextAction refresh onClick={geometry.state === 'unavailable' ? geometry.retry : retryScene}>重试</TextAction>
                        </div> : labelsUnavailable && scene && <div className="map-issue" role="status">
                            部分地名可能被建筑遮挡。<TextAction refresh onClick={() => scene.retryLabels()}>重试</TextAction>
                        </div>}
                        {body}
                    </>}
                    {notice && <p className="notice" role="status">{notice}<button aria-label="知道了" onClick={() => setNotice(null)}><Cross /></button></p>}
                </div>
            </section>
            {viewsOpen && <Sheet title={view.modeLabel} onClose={() => setViewsOpen(false)}>
                <button className="kv" onClick={() => setViewsOpen(false)}><span className="v"><b>{view.map}</b><small>地点、空教室和路线</small></span><span className="rnow">当前</span></button>
                <a className="kv" href={`/world/?${new URLSearchParams({ map: params.toString() })}`} data-astro-reload data-astro-prefetch="false">
                    <span className="v"><b>{view.game}</b><small>{view.experimental}</small></span><Chevron />
                </a>
            </Sheet>}
            {campusOpen && <Sheet title="校区" onClose={() => setCampusOpen(false)}>
                <div className="kv"><span className="v"><b>仙林</b>{model && <small>{model.buildings.length} 栋楼</small>}</span><span className="rnow">当前</span></div>
                <div className="kv" style={{ opacity: .55 }}><span className="v"><b>三牌楼</b><small>地图资料收集中 · 敬请期待</small></span></div>
                <div className="kv" style={{ opacity: .55 }}><span className="v"><b>锁金</b><small>地图资料收集中 · 敬请期待</small></span></div>
            </Sheet>}
        </div>
    );
}

function Ruler({ periods, date, min, now, onChange }: { periods: TeachingPeriod[]; date: string; min: number; now: { date: string; min: number }; onChange: (min: number) => void }) {
    const element = useRef<HTMLDivElement>(null);
    const dragging = useRef(false);
    const from = (event: ReactPointerEvent) => {
        const box = element.current!.getBoundingClientRect();
        onChange(Math.round((RULER_START + Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * (RULER_END - RULER_START)) / 5) * 5);
    };
    return (
        <div className="ruler" ref={element} role="slider" aria-label="查看的时刻" aria-valuemin={RULER_START} aria-valuemax={RULER_END} aria-valuenow={min} aria-valuetext={hm(min)} tabIndex={0}
            onKeyDown={event => { if (event.key === 'ArrowLeft') onChange(Math.max(RULER_START, min - 5)); if (event.key === 'ArrowRight') onChange(Math.min(RULER_END, min + 5)); }}
            onPointerDown={event => { dragging.current = true; event.currentTarget.setPointerCapture(event.pointerId); from(event); event.preventDefault(); }}
            onPointerMove={event => { if (dragging.current) from(event); }}
            onPointerUp={() => { dragging.current = false; }}>
            <div className="base">{periods.map(period => <div key={period.period} className="per" style={{ left: percent(minutesOf(period.start)), width: `${(minutesOf(period.end) - minutesOf(period.start)) / (RULER_END - RULER_START) * 100}%` }} />)}</div>
            {[8, 10, 12, 14, 16, 18, 20].map(hour => <span key={hour} className="tick" style={{ left: percent(hour * 60) }}>{hour}</span>)}
            {date === now.date && <div className="nowt" style={{ left: percent(now.min) }} />}
            <div className="cur" style={{ left: percent(min) }} />
        </div>
    );
}

function PeriodStrip({ periods, state, min }: { periods: TeachingPeriod[]; state: RoomState; min: number }) {
    const busy = (period: TeachingPeriod) => state.occupants.some(occupant => occupant.periods[0] <= period.period && period.period <= occupant.periods[1]);
    const breaks = new Set([5, 9]);
    let position: number | null = null;
    const widths = periods.flatMap(period => [{ start: minutesOf(period.start), end: minutesOf(period.end), width: 1 }, ...(breaks.has(period.period) ? [{ start: minutesOf(period.end), end: minutesOf(periods.find(next => next.period === period.period + 1)?.start ?? period.end), width: .35 }] : [])]);
    const total = widths.reduce((sum, item) => sum + item.width, 0);
    let passed = 0;
    for (const item of widths) {
        if (min < item.start) { position = passed / total; break; }
        if (min <= item.end) { position = (passed + (min - item.start) / Math.max(1, item.end - item.start) * item.width) / total; break; }
        passed += item.width;
    }
    return <>
        <div className="strip">{periods.map(period => <span key={period.period} className="seg"><i className={busy(period) ? 'b' : ''} />{breaks.has(period.period) && <i className="gap" />}</span>)}{position !== null && <u style={{ left: `${(position * 100).toFixed(1)}%` }} />}</div>
        <div className="stripn">{periods.map(period => <span key={period.period} className="seg"><span>{period.period}</span>{breaks.has(period.period) && <span className="gap" />}</span>)}</div>
    </>;
}
