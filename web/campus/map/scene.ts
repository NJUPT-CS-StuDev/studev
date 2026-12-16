// One campus scene whose light, colour and room states follow the viewed moment. A flat map is this scene seen
// from straight above; there is no second mode. The twin draws everything — ground, buildings, routes and the open
// floor — and the words over it are this page's own labels, placed where the twin projects them.
import type { Geometry, Position } from 'geojson';
import type { RoutePoint } from 'wayfind';
import { attach, type WalkWorldSources, type CameraUpdate, type FloorGeometry, type PaddingOptions, type RoomState as TwinRoomState, type Twinview } from 'twinview';
import tokens from '../../../design/tokens.json';
import type { RoomTier } from '@/world/rooms';
import { polygons } from './model/frame';

interface ModelFloor { level: number; plate: Geometry; cores: { kind: string; geometry: Geometry }[]; rooms: { id: string; geometry: Geometry }[] }

export interface CampusModel {
    buildings: { id: string; levels: number; height: number; geometry: Geometry }[];
    context: { height: number; geometry: Geometry }[];
    floors: Record<string, ModelFloor>;
}
export interface SceneLabel { id: string; text: string; count?: number; at: Position; height: number; minZoom: number; priority: number; className: string }
export interface RoomPaint { id: string; tier: RoomTier | 'picked'; label: string; named: boolean }
export interface SceneHandlers { onBuilding: (id: string) => void; onRoom: (id: string) => void; onPlace: (id: string) => void; onEmpty: () => void; onView: () => void; onWalk: (walk: WalkView | null) => void; onFail: (error: unknown) => void }
/** What the page shows while the camera stands at eye height: where the feet are, and the stick being held. */
export interface WalkView { floor: { building: string; level: number } | null; passage: 'door' | 'stairs' | 'lift' | 'blocked' | null; stick: { origin: [number, number]; point: [number, number] } | null }
/** The published campus the walking camera stands on: the same files the map already reads. */
export type WalkSources = Pick<WalkWorldSources, 'entities' | 'model' | 'network'>;
export type Padding = PaddingOptions;

const FLAT = 0.14;
const LIFT = 3;
const EYE = 1.6;
/** Every shape the model gives a floor is a polygon or several. */
type Area = FloorGeometry & Geometry;
const ring = (geometry: Geometry) => polygons(geometry)[0]?.[0] ?? [];
const bounds = (geometry: Geometry) => {
    let box = [Infinity, Infinity, -Infinity, -Infinity] as [number, number, number, number];
    for (const polygon of polygons(geometry)) for (const part of polygon) for (const [x, y] of part) box = [Math.min(box[0], x!), Math.min(box[1], y!), Math.max(box[2], x!), Math.max(box[3], y!)];
    return box;
};
const shrink = (geometry: Geometry, by: number): Geometry => {
    const inset = (part: Position[]) => {
        const n = part.length - 1 || 1;
        let x = 0, y = 0;
        for (let i = 0; i < n; i++) { x += part[i]![0]!; y += part[i]![1]!; }
        x /= n; y /= n;
        return part.map(p => [x + (p[0]! - x) * by, y + (p[1]! - y) * by]);
    };
    return geometry.type === 'Polygon' ? { type: 'Polygon', coordinates: geometry.coordinates.map(inset) }
        : geometry.type === 'MultiPolygon' ? { type: 'MultiPolygon', coordinates: geometry.coordinates.map(polygon => polygon.map(inset)) } : geometry;
};
const principalBearing = (geometry: Geometry) => {
    const points = ring(geometry);
    // East and north at the footprint's own latitude, so a degree east weighs what a metre does there.
    const cosine = Math.cos((points[0]?.[1] ?? 0) * Math.PI / 180);
    let best = 0, angle = 0;
    for (let i = 0; i < points.length - 1; i++) {
        const dx = (points[i + 1]![0]! - points[i]![0]!) * cosine;
        const dy = points[i + 1]![1]! - points[i]![1]!;
        if (dx * dx + dy * dy > best) { best = dx * dx + dy * dy; angle = Math.atan2(dx, dy) * 180 / Math.PI; }
    }
    let bearing = angle - 90;
    while (bearing > 90) bearing -= 180;
    while (bearing < -90) bearing += 180;
    return bearing;
};


export class CampusScene {
    /** The twin itself; the camera methods the page uses (bearing, pitch, easeTo, resize) are its own. */
    map!: Twinview;
    private readonly host: HTMLElement;
    private readonly labelHost: HTMLElement;
    private readonly model: CampusModel;
    private readonly handlers: SceneHandlers;
    private readonly byId: Map<string, CampusModel['buildings'][number]>;
    private ready = false;
    private destroyed = false;
    private readonly canvas: HTMLCanvasElement;
    private queued: (() => void)[] = [];
    private settled: (() => void)[] | null = [];
    private night = false;
    private building: string | null = null;
    private floor: number | null = null;
    private level = 0;
    private flatten = 1;
    private animation = 0;
    private labels: (SceneLabel & { el: HTMLElement; w: number; h: number })[] = [];
    private roomLabels: { el: HTMLElement; at: Position; box: [number, number, number, number]; picked: boolean; min: number }[] = [];
    private rooms: RoomPaint[] = [];
    private labelFrame?: number;
    private walking = false;
    private stick: WalkView['stick'] = null;
    private walkFloor = '';
    /** Building labels the twin last reported as hidden behind something nearer; asked again after every layout. */
    private occluded = new Set<HTMLElement>();
    private asking = 0;
    private me: HTMLElement;
    private meAt: Position | null = null;

    constructor(host: HTMLElement, labelHost: HTMLElement, base: string, model: CampusModel, center: Position, pitch: number, handlers: SceneHandlers) {
        this.host = host;
        this.labelHost = labelHost;
        this.model = model;
        this.handlers = handlers;
        this.byId = new Map(model.buildings.map(building => [building.id, building]));
        this.me = document.createElement('div');
        this.me.className = 'you';
        labelHost.appendChild(this.me);
        const canvas = this.canvas = document.createElement('canvas');
        canvas.className = 'twin';
        host.appendChild(canvas);
        const camera: CameraUpdate = { center: center as [number, number], zoom: innerWidth >= 1000 ? 16.05 : 15.75, pitch, bearing: -24 };
        void attach(canvas, { manifestUrl: `${base}/manifest.json`, packUrl: `${base}/twin.pack`, camera, cameraLimits: { minZoom: 13.5, maxZoom: 21, maxPitch: 85 } }).then(map => {
            if (this.destroyed) { map.dispose(); return; }
            this.map = map;
            map.on('move', () => this.viewChanged());
            map.on('moveend', () => this.viewChanged());
            map.on('click', event => this.onClick(event.point));
            map.input.onInput(({ joystick }) => {
                const stick = joystick ? { origin: [joystick.origin[0], joystick.origin[1]] as [number, number], point: [joystick.point[0], joystick.point[1]] as [number, number] } : null;
                if (!this.walking || (stick === null && this.stick === null)) return;
                this.stick = stick;
                this.reportWalk();
            });
            const stop = map.onFrame(stats => {
                if (stats.firstDetailMs === null && !stats.error) return;
                stop();
                const waiting = this.settled ?? [];
                this.settled = null;
                waiting.forEach(run => run());
            });
            this.ready = true;
            this.queued.splice(0).forEach(run => run());
            this.viewChanged();
        }, error => { if (!this.destroyed) handlers.onFail(error); });
        labelHost.addEventListener('click', this.onLabelClick);
    }

    private readonly onLabelClick = (event: MouseEvent) => {
        const target = (event.target as HTMLElement).closest<HTMLElement>('.lb');
        if (target?.dataset.id) (target.dataset.kind === 'building' ? this.handlers.onBuilding : this.handlers.onPlace)(target.dataset.id);
    };

    private viewChanged() {
        if (!this.ready || this.destroyed) return;
        if (this.walkSource && !this.walkLoading && this.map.getZoom() > 19.5) void this.ensureWalking().catch(() => {});
        if (this.labelFrame !== undefined) return;
        this.labelFrame = requestAnimationFrame(() => {
            this.labelFrame = undefined;
            this.placeLabels();
            this.handlers.onView();
        });
    }
    whenReady(run: () => void) { if (this.ready) run(); else this.queued.push(run); }
    /** Once the view the page opened on has its full detail; later downloads wait for this. */
    whenSettled(run: () => void) { if (this.settled) this.settled.push(run); else run(); }
    private walkSource: (() => Promise<WalkSources>) | null = null;
    private walkLoading: Promise<void> | null = null;
    /** Walking stands on the published floors and paths. They are fetched only when someone comes near the ground or
     * asks to walk, so the opening view never waits for or competes with them. */
    offerWalking(source: () => Promise<WalkSources>) { this.walkSource = source; }
    private ensureWalking(): Promise<void> {
        if (!this.walkSource) return Promise.reject(new Error('walking is not offered'));
        return this.walkLoading ??= this.walkSource().then(sources => this.enableWalking(sources)).catch(error => { this.walkLoading = null; throw error; });
    }
    private enableWalking(sources: WalkSources) {
        if (!this.ready || this.destroyed) return;
        this.map.setWalkWorld(sources);
        const network = (typeof sources.network === 'string' ? JSON.parse(sources.network) : sources.network) as { nodes: [number, number, number][] };
        this.ground = network.nodes.filter(node => node[2] === 0).map(node => [node[0], node[1]]);
        this.map.setMaxZoom(24);
        this.map.onWalk(state => {
            // Entered only once truly at eye height, left only well above it, so the controls never flicker at the edge.
            const near = state.support !== null && state.firstPersonWeight >= 0.98 && state.eyeOverSupportM <= EYE + 0.2;
            const far = state.support === null || state.firstPersonWeight < 0.9 || state.eyeOverSupportM > EYE + 0.4;
            const walking = this.walking ? !far : near;
            const support = state.support;
            const floor = walking && support?.kind === 'floor' ? `${support.building}/${support.level}` : '';
            const passage = state.progress.phase === 'passage' ? state.progress.via : state.progress.phase === 'blocked' ? 'blocked' : null;
            if (walking === this.walking && floor === this.walkFloor && passage === this.walkPassage) return;
            this.walking = walking;
            this.walkFloor = floor;
            this.walkPassage = passage;
            if (!walking) this.stick = null;
            this.reportWalk();
        });
    }
    private walkPassage: WalkView['passage'] = null;
    /** Outdoor path points: somewhere a body can actually stand. */
    private ground: [number, number][] = [];
    /** Path points nearest first. A path point is where a body usually stands, but only the walking model can say. */
    private groundNear(at: [number, number], count: number): [number, number][] {
        const k = Math.cos(at[1] * Math.PI / 180);
        const gap = (point: [number, number]) => ((point[0] - at[0]) * k) ** 2 + (point[1] - at[1]) ** 2;
        return [...this.ground].sort((a, b) => gap(a) - gap(b)).slice(0, count);
    }
    private reportWalk() {
        if (!this.walking) { this.handlers.onWalk(null); return; }
        const slash = this.walkFloor.lastIndexOf('/');
        const floor = this.walkFloor ? { building: this.walkFloor.slice(0, slash), level: Number(this.walkFloor.slice(slash + 1)) } : null;
        this.handlers.onWalk({ floor, passage: this.walkPassage, stick: this.stick });
    }
    /** Stand at eye height on the path nearest the middle of the view (a roof or a lake is nowhere to stand). The
     * walking model places the feet on verified ground and the eye above them; a camera lowered toward the map surface
     * would stop on whatever roof is there instead. */
    async walkHere() {
        await this.ensureWalking();
        if (this.destroyed) return false;
        const center = this.map.getCenter();
        const points = this.groundNear([center[0], center[1]], 24);
        if (points.length === 0) return false;
        const view = { center, zoom: this.map.getZoom(), pitch: this.map.getPitch(), bearing: this.map.getBearing() };
        this.map.stop();
        // At eye height the camera needs to be looking ahead to stay within its zoom limits.
        this.map.jumpTo({ pitch: 85 });
        for (const point of points) {
            if (this.map.spawnAt(point)) return true;
        }
        this.map.jumpTo(view);
        return false;
    }
    /** Back up to the map, looking down at the same place. */
    rise() {
        this.map.stopWalking();
        this.map.jumpTo({ zoom: 18, pitch: 52 });
        this.walking = false;
        this.walkFloor = '';
        this.walkPassage = null;
        this.stick = null;
        this.reportWalk();
    }
    /** One floor up or down by the stairs or lift at hand; the walking model refuses where there is none. */
    stepFloor(step: -1 | 1) {
        const key = step === 1 ? 'PageUp' : 'PageDown';
        this.map.input.push({ type: 'key', key, pressed: true });
        this.map.input.push({ type: 'key', key, pressed: false });
    }
    resize() { if (this.ready && !this.destroyed) this.map.resize(); }
    destroy() {
        this.destroyed = true;
        this.labelHost.removeEventListener('click', this.onLabelClick);
        if (this.labelFrame !== undefined) cancelAnimationFrame(this.labelFrame);
        cancelAnimationFrame(this.animation);
        if (this.ready) this.map.dispose();
        this.canvas.remove();
        this.labelHost.replaceChildren();
    }

    /** The campus is lit by the sun of the shown moment in Beijing time; a dark site only grades the same light darker. */
    setMoment(date: string, min: number, dark: boolean) {
        this.labelHost.classList.toggle('scene-dark', dark);
        if (!this.ready) return;
        const at = new Date(`${date}T${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00+08:00`);
        this.map.setTime(at);
        this.map.setGrade(dark ? 'dark' : 'normal');
        const night = isNight(at);
        if (night !== this.night) {
            this.night = night;
            this.labelHost.classList.toggle('scene-night', night);
            if (this.building) this.paintRooms(this.rooms);
        }
    }
    /** Every classroom's state at the shown moment: busy rooms light their windows. */
    setRoomStates(states: ReadonlyMap<string, TwinRoomState>) { this.map?.setRoomStates(states); }

    private floorIds(building: string) { return Object.keys(this.model.floors).filter(id => id.startsWith(`${building}/`)); }
    hasFloors(building: string) { return this.floorIds(building).length > 0; }
    floorsOf(building: string) { return this.floorIds(building).map(id => this.model.floors[id]!.level).sort((a, b) => a - b); }
    roomsOf(building: string, level: number) { return this.model.floors[`${building}/${level}`]?.rooms ?? []; }
    centreOf(id: string) {
        const shape = this.byId.get(id);
        if (!shape) return null;
        const box = bounds(shape.geometry);
        return [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] as Position;
    }
    private animate(ms: number, frame: (t: number) => void) {
        cancelAnimationFrame(this.animation);
        const start = performance.now();
        const step = (now: number) => {
            const t = Math.min(1, (now - start) / ms);
            frame(t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
            if (t < 1) this.animation = requestAnimationFrame(step);
            this.placeLabels();
        };
        this.animation = requestAnimationFrame(step);
    }
    private setFlatten(value: number) {
        this.flatten = value;
        this.map.setFlatten(value);
    }
    /** Opens a building at a floor: the part above lifts away and the campus sinks. */
    /** `focus` null leaves the camera where the caller put it. */
    enter(building: string, level: number, rooms: RoomPaint[], padding: Padding, pitch: number, focus: Geometry[] | null, instant: boolean) {
        const shape = this.byId.get(building);
        if (!shape) return;
        const same = this.building === building;
        const previousFloor = this.floor;
        this.building = building;
        this.floor = level;
        const floorHeight = shape.height / shape.levels;
        const target = (level - 1) * floorHeight;
        this.paintRooms(rooms);
        this.map.setFade(1);
        if (instant) { this.level = target; this.map.setFloorView(0, 0, target); this.setFlatten(FLAT); }
        else if (same) { const from = this.level; this.animate(380, t => { this.level = from + (target - from) * t; this.map.setFloorView(0, 0, this.level); }); }
        else { this.level = target; const start = this.flatten; this.animate(780, t => { this.map.setFloorView(t, 1 - t, target); this.setFlatten(start + (FLAT - start) * t); }); }
        if (focus && (!same || previousFloor !== level || focus.length)) this.fly(shape.geometry, padding, pitch, focus, instant);
    }
    /** Colours and labels of the open floor. */
    paintRooms(rooms: RoomPaint[]) {
        if (!this.building || this.floor === null) return;
        this.rooms = rooms;
        const shape = this.byId.get(this.building)!;
        const light = this.night ? 'night' : 'day';
        const palette = tokens.scene.room[light];
        const data = this.model.floors[`${this.building}/${this.floor}`];
        const paint = new Map(rooms.map(room => [room.id, room]));
        this.map.setFloor({
            building: this.building, level: this.floor, plate: (data?.plate ?? shape.geometry) as Area,
            rooms: (data?.rooms ?? []).map(room => ({ id: room.id, geometry: shrink(room.geometry, .97) as Area, color: palette[paint.get(room.id)?.tier ?? 'other'] })),
            cores: (data?.cores ?? []).map(core => ({ kind: core.kind, geometry: core.geometry as Area })),
            shell: shape.geometry as Area, heightM: shape.height, levels: shape.levels,
            modelColor: tokens.scene[light].model, slabColor: tokens.scene[light].slab,
        });
        this.roomLabels.forEach(label => label.el.remove());
        this.roomLabels = (data?.rooms ?? []).flatMap(room => {
            const item = paint.get(room.id);
            if (!item) return [];
            const el = document.createElement('div');
            el.className = `lb room ${item.tier === 'picked' ? 'picked' : item.named ? 'named' : item.tier}`;
            el.textContent = item.label;
            this.labelHost.appendChild(el);
            const box = bounds(room.geometry);
            return [{ el, at: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], box, picked: item.tier === 'picked', min: item.named ? 48 : 20 }];
        });
        for (const core of data?.cores ?? []) {
            const el = document.createElement('div');
            el.className = 'lb core';
            el.textContent = ({ stairs: '楼梯', wc: '卫生间', lift: '电梯' } as Record<string, string>)[core.kind] ?? '';
            this.labelHost.appendChild(el);
            const box = bounds(core.geometry);
            this.roomLabels.push({ el, at: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], box, picked: false, min: 22 });
        }
        this.placeLabels();
    }
    private fly(geometry: Geometry, padding: Padding, pitch: number, focus: Geometry[], instant: boolean) {
        const boxes = (focus.length ? focus : [geometry]).map(bounds);
        const area: [[number, number], [number, number]] = [[Math.min(...boxes.map(b => b[0])), Math.min(...boxes.map(b => b[1]))], [Math.max(...boxes.map(b => b[2])), Math.max(...boxes.map(b => b[3]))]];
        const bearing = principalBearing(geometry);
        const shown = pitch > 0 ? Math.min(pitch, 44) : 0;
        const camera = this.map.cameraForBounds(area, { padding, bearing, pitch: shown, maxZoom: 19.1 });
        const options = { center: camera?.center ?? this.map.getCenter(), zoom: Math.max(camera?.zoom ?? 18, innerWidth >= 1000 ? 18.3 : 18.1), bearing, pitch: shown };
        if (instant) this.map.jumpTo(options); else this.map.flyTo({ ...options, duration: 1050, essential: true, curve: 1.3 });
    }
    exit() {
        if (!this.building) return;
        this.building = null;
        this.floor = null;
        this.map.setFloor(null);
        this.map.setFade(0);
        this.roomLabels.forEach(label => label.el.remove());
        this.roomLabels = [];
        const start = this.flatten;
        this.animate(520, t => this.setFlatten(start + (1 - start) * t));
    }
    focusPoint(at: Position, padding: Padding, instant: boolean) {
        const options = { center: at as [number, number], zoom: Math.max(this.map.getZoom(), 17.4), padding };
        if (instant) this.map.jumpTo(options); else this.map.flyTo({ ...options, duration: 900, essential: true });
    }
    /** Routes through the campus and inside its buildings, each point at its own floor and walking height. */
    showRoutes(routes: RoutePoint[][], chosen: number, padding: Padding, pitch: number) {
        this.map.setRoutes(routes, chosen, { day: tokens.scene.route.day, night: tokens.scene.route.night });
        const line = routes[chosen]?.map(point => point.position);
        if (!line?.length) return;
        const box: [[number, number], [number, number]] = [[Math.min(...line.map(p => p[0])), Math.min(...line.map(p => p[1]))], [Math.max(...line.map(p => p[0])), Math.max(...line.map(p => p[1]))]];
        const camera = this.map.cameraForBounds(box, { padding, pitch: pitch > 0 ? 45 : 0, bearing: this.map.getBearing() });
        if (camera) this.map.flyTo({ center: camera.center, zoom: Math.min(camera.zoom ?? 17, 18.6), pitch: pitch > 0 ? 45 : 0, duration: 1000, essential: true });
    }
    /** Turn the camera directly under a pointer; bearing is unbounded, pitch stays within what the scene can show. */
    steer(turn: number, lean: number) {
        this.map.jumpTo({ bearing: this.map.getBearing() + turn, pitch: Math.max(0, Math.min(this.building ? 44 : 85, this.map.getPitch() + lean)) });
    }
    /** Back to north, seen from straight above; from there, back to the raised view. Returns the pitch it heads for. */
    square() {
        const upright = this.map.getPitch() < 4 && Math.abs(this.map.getBearing()) < 1;
        const pitch = upright ? (this.building ? 44 : 52) : 0;
        this.map.easeTo({ bearing: 0, pitch, duration: 800, essential: true });
        return pitch;
    }
    setMe(at: Position | null) { this.meAt = at; this.placeLabels(); }

    /* ---- labels drawn over the twin, projected at their real height ---- */
    setLabels(labels: SceneLabel[]) {
        this.labels.forEach(label => label.el.remove());
        this.labels = labels.map(label => {
            const el = document.createElement('div');
            el.className = `lb ${label.className}`;
            el.dataset.id = label.id;
            el.dataset.kind = label.className.includes('place') ? 'place' : 'building';
            el.append(label.text);
            if (label.count !== undefined) { const count = document.createElement('span'); count.className = 'n'; el.append(count); }
            this.labelHost.appendChild(el);
            return { ...label, el, w: 0, h: 0 };
        });
        this.placeLabels();
    }
    setCounts(counts: Map<string, number>) {
        for (const label of this.labels) {
            const span = label.el.querySelector<HTMLElement>('.n');
            if (!span) continue;
            const count = counts.get(label.id) ?? 0;
            if (span.textContent === String(count)) continue;
            span.textContent = String(count);
            label.el.classList.toggle('none', !count);
            label.w = 0;
        }
    }
    /** A point at a height above the twin's ground there. */
    private anchor(at: Position, metres: number): [number, number, number] {
        const ground = this.map.groundHeight([at[0]!, at[1]!]) ?? 0;
        return [at[0]!, at[1]!, ground + metres];
    }
    /** A modelled building's word stands on the roof the twin actually draws; anything else at its height above ground. */
    private labelAnchor(label: SceneLabel, flatten: number): [number, number, number] {
        const top = this.byId.has(label.id) ? this.map.buildingTop(label.id) : null;
        if (!top) return this.anchor(label.at, label.height * flatten);
        const base = this.map.buildingBaseHeight(label.id) ?? top[2];
        return [top[0], top[1], base + (top[2] - base) * flatten];
    }
    private screen(at: Position, metres: number) { return this.map.project(this.anchor(at, metres)); }
    /** A word stays only where its anchor can be seen; the answer for one layout arrives by the next frame or so. */
    private askVisibility(asked: { el: HTMLElement; at: [number, number, number] }[]) {
        const ask = ++this.asking;
        // Asked a little above the anchor: a point on the roof itself is a tie with the roof's own depth.
        void this.map.visible(asked.map(({ at }) => [at[0], at[1], at[2] + LIFT] as [number, number, number])).then(seen => {
            if (this.destroyed || ask !== this.asking) return;
            const hidden = new Set(asked.filter((_, i) => !seen[i]).map(item => item.el));
            if (hidden.size === this.occluded.size && [...hidden].every(id => this.occluded.has(id))) return;
            this.occluded = hidden;
            this.viewChanged();
        }, error => {
            // Disposing the scene rejects outstanding depth queries, even on a normal Back.
            if (!this.destroyed && ask === this.asking) this.handlers.onFail(error);
        });
    }
    private placeLabels() {
        if (!this.ready || this.destroyed) return;
        const zoom = this.map.getZoom();
        // Read every size the layout needs in one pass before any word moves: a read after a write forces the
        // browser to lay the page out again, once per word.
        const unmeasured = this.labels.filter(label => !label.w);
        for (const label of unmeasured) label.el.style.display = 'block';
        const { clientWidth: width, clientHeight: height } = this.host;
        for (const label of unmeasured) { label.w = label.el.offsetWidth; label.h = label.el.offsetHeight; }
        const taken: number[][] = [];
        const open = this.building && this.hasFloors(this.building);
        const asked: { el: HTMLElement; at: [number, number, number] }[] = [];
        for (const label of [...this.labels].sort((a, b) => a.priority - b.priority)) {
            if (zoom < label.minZoom || (open && (label.id === this.building || label.className.includes('place')))) { label.el.style.display = 'none'; continue; }
            const anchor = this.labelAnchor(label, open ? this.flatten : 1);
            const point = this.map.project(anchor);
            if (!point || point.x < -40 || point.x > width + 40 || point.y < 0 || point.y > height) { label.el.style.display = 'none'; continue; }
            asked.push({ el: label.el, at: anchor });
            if (this.occluded.has(label.el)) { label.el.style.display = 'none'; continue; }
            const box = [point.x - label.w / 2 - 4, point.y - label.h / 2 - 6, point.x + label.w / 2 + 4, point.y + label.h / 2 + 2];
            if (taken.some(other => box[0]! < other[2]! && other[0]! < box[2]! && box[1]! < other[3]! && other[1]! < box[3]!)) { label.el.style.display = 'none'; continue; }
            taken.push(box);
            label.el.style.display = 'block';
            label.el.style.transform = `translate(${(point.x - label.w / 2).toFixed(1)}px,${(point.y - 2 - label.h / 2).toFixed(1)}px)`;
        }
        this.askVisibility(asked);
        const roomTop = this.map.floorRoomHeight() ?? 0;
        for (const label of this.roomLabels) {
            const a = this.map.project([label.box[0], label.box[1], roomTop]);
            const b = this.map.project([label.box[2], label.box[3], roomTop]);
            const point = this.map.project([label.at[0]!, label.at[1]!, roomTop]);
            if (!a || !b || !point || (!label.picked && (Math.hypot(a.x - b.x, a.y - b.y) * .62 < label.min || zoom < 17.4))) { label.el.style.display = 'none'; continue; }
            label.el.style.display = 'block';
            label.el.style.transform = `translate(${point.x.toFixed(1)}px,${point.y.toFixed(1)}px) translate(-50%,-50%)`;
        }
        const me = this.meAt && this.screen(this.meAt, 0);
        this.me.style.display = me ? 'block' : 'none';
        if (me) this.me.style.transform = `translate(${me.x.toFixed(1)}px,${me.y.toFixed(1)}px)`;
    }
    private onClick(point: { x: number; y: number }) {
        const hit = this.map.pick(point.x, point.y);
        if (hit.room && this.building) { this.handlers.onRoom(hit.room); return; }
        if (hit.building) { this.handlers.onBuilding(hit.building); return; }
        this.handlers.onEmpty();
    }
}

/** Night for the labels' colours: the sun below the horizon at the campus, roughly, from the clock. */
function isNight(at: Date) {
    const hour = (at.getUTCHours() + 8) % 24 + at.getUTCMinutes() / 60;
    return hour < 6.2 || hour > 17.6;
}
