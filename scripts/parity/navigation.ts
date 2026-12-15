import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { initialize, Navigator, Router, type Endpoint, type Maneuver, type Mode, type Route, type RouteRequest } from 'wayfind';

// Outdoor crossings, entrances, upper floors, step-free journeys and dismounts.
const walks: [string | Endpoint, string, boolean?][] = [
    ['南门', '图书馆'], ['北门', '一食堂'], ['西门', '新体育馆'], ['东门', '北区运动场'],
    ['大学生活动中心', '南区运动场'], ['二食堂', '教2-519'], ['一食堂', '教3-218'],
    ['教1-302', '教4-413'], ['教4-101', '教4-519'], ['教3-404', '三食堂'],
    ['梅苑2栋', '教2-413'], ['新体育馆', '教1-101'], ['图书馆', '教3-215'],
    ['南门', '教4-101', true], ['图书馆', '北门', true], ['教1', '二食堂', true],
    [{ type: 'position', position: [118.9262, 32.1146], level: 0 }, '教4'],
];
const rides: typeof walks = [['南门', '教4-413'], ['北门', '教1-302']];
const target = (name: string): Endpoint => ({ type: 'target', id: '仙林/' + name });

function step(m: Maneuver) {
    return { type: m.type, modifier: m.modifier, instruction: m.instruction, choice: m.choice ?? null,
        guidance_level: m.guidance_level ?? null, target_label: m.target_label ?? null, following_actions: m.following_actions };
}

// Retain every vertex and floor transition. Sample long edges at roughly walking speed.
function* trace(route: Route) {
    let time = 0;
    for (const [i, point] of route.path.entries()) {
        const from = route.path[i - 1] ?? point;
        const distance = i ? route.geometry_offsets_m[i]! - route.geometry_offsets_m[i - 1]! : 0;
        const count = Math.max(1, Math.ceil(distance / 2));
        for (let j = 1; j <= count; j++) {
            const coord = (axis: 0 | 1) => from.position[axis] + (point.position[axis] - from.position[axis]) * j / count;
            yield [coord(0), coord(1), j === count ? point.level : from.level, 3, null, time += 1200] as const;
        }
    }
}

function replay(route: Route) {
    const navigator = new Navigator(route);
    const fixes = [...trace(route)], changes = [];
    let previous = '';
    try {
        for (const [i, fix] of fixes.entries()) {
            const u = navigator.update(...fix);
            const view = { mode: u.active_mode ?? null, level: u.matched_level, off_route: u.off_route, arrived: u.arrived,
                current: step(u.current.maneuver), next: u.next ? step(u.next.maneuver) : null, voice: u.voice_prompts };
            const text = JSON.stringify(view);
            if (text !== previous) changes.push({ i, ...view });
            previous = text;
        }
    } finally { navigator.free(); }
    return { route, fixes, changes };
}

export async function navigation(map: string) {
    const graph = readFileSync('public' + map + '/仙林/network.json');
    const graphSha = createHash('sha256').update(graph).digest('hex');
    await initialize(readFileSync(new URL('../wasm/wayfind_wasm_bg.wasm', import.meta.resolve('wayfind'))));
    const router = new Router(graph.toString('utf8'));
    function cases(mode: Mode, inputs: typeof walks) {
        return inputs.map(([from, to, avoid_steps = false], i) => {
            const id = mode + '-' + i + '-' + to;
            const request: RouteRequest = { origin: typeof from === 'string' ? target(from) : from, destination: target(to),
                mode, avoid_steps, max_snap_distance_m: 100, alternatives: typeof from === 'string' ? 1 : 3 };
            const routes = router.route(request).routes.map(replay);
            if (!routes.length || !routes.every(r => r.changes.at(-1)?.arrived) || (mode === 'bike' && !routes.some(r => r.route.mode_change))) throw Error('Invalid journey ' + id);
            return { id, request, routes };
        });
    }
    try {
        const rows = [...cases('walk', walks), ...cases('bike', rides)];
        const walking = rows.filter(row => row.request.mode === 'walk').flatMap(row => row.routes);
        const cards = walking.reduce((n, r) => n + r.route.maneuvers.length, 0);
        const fixes = walking.reduce((n, r) => n + r.fixes.length, 0);
        const messages = walking.flatMap(r => r.changes).flatMap(c => c.voice).length;
        if (walks.length < 17 || rides.length < 2 || cards < 162 || fixes < 5430 || messages < 150)
            throw Error('The campus navigation corpus has lost coverage');
        writeFileSync('node_modules/.cache/parity/navigation.json', JSON.stringify({ graphSha, rows }));
        console.log('Navigation:', { walks: walks.length, rides: rides.length, cards, fixes, messages });
    } finally { router.free(); }
}
