import ts from 'typescript';
import { helpSlots, validGuide, validHelp } from '../../web/campus/world/guide.ts';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TeachingTerm, TeachingPeriod, TeachingClass, TeachingMeeting, Exam, ExamChange, ExamSource, ExamVersion, Lab, Room, Building, Campus } from '../../web/campus/world/facts.ts';

export interface FactTerms { built_at: string; teaching: string[]; exams: string[]; labs: string[]; rooms?: string[] }
const read = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, 'utf8')) as T;
const write = async (path: string, value: unknown) => { await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, JSON.stringify(value)); };
interface MapPlace { id: string; kind: string; parent?: string; name?: string; names?: readonly string[] }

/** Reject repeated field names, including equivalent Unicode escapes, before packaging.
 * JSON.parse alone would keep just the last property at each level. */
export function readGuide(source: string) {
    const value: unknown = JSON.parse(source);
    function visit(node: ts.Node) {
        if (ts.isObjectLiteralExpression(node)) {
            const seen = new Set<string>();
            for (const field of node.properties) {
                if (!ts.isPropertyAssignment(field) || !ts.isStringLiteral(field.name)) throw new Error('Invalid campus/guide.json key');
                const key = field.name.text;
                if (seen.has(key)) throw new Error('Duplicate key in campus/guide.json: ' + key);
                seen.add(key);
            }
        }
        ts.forEachChild(node, visit);
    }
    visit(ts.parseJsonText('campus/guide.json', source));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid campus/guide.json');
    const { help = {}, ...guide } = value as Record<string, unknown>;
    if (!validGuide(guide)) throw new Error('Invalid campus/guide.json');
    if (!validHelp(help) || !Object.keys(help).every(k => helpSlots.some(slot => slot === k)))
        throw new Error('Invalid campus/guide.json help');
    return { guide, help };
}

/** Package facts while deriving academic room indexes from canonical map ids. */
export async function packageFacts(dir: string, out: string, index: FactTerms, mapPlaces: MapPlace[]) {
    const edition = readGuide(await readFile(new URL('../../campus/guide.json', import.meta.url), 'utf8'));
    const clocks = (await readdir(join(dir, 'teaching'), { withFileTypes: true })).filter(d => d.isDirectory()).map(d => d.name);
    if (!clocks.length || index.teaching.some(id => !clocks.includes(id))) throw new Error('missing semester clock');
    const semesters = [];
    for (const id of clocks.sort()) semesters.push(await packageTerm(dir, out, index, id));

    // The publication date decides which schedule the campus opens. A new term
    // may arrive months before its first day. A break belongs to the previous term.
    const today = new Date(Date.parse(index.built_at) + 8 * 3600_000).toISOString().slice(0, 10);
    const current = semesters.findLast(item => item.start <= today) ?? semesters[0]!;
    const calendar = await read<{ terms: { number: number; start: string }[] }>(join(dir, 'calendar.json'));
    const byStart = new Map(semesters.map(item => [item.start, item]));
    if (byStart.size !== semesters.length) throw new Error('two semesters start on the same day');
    await write(join(out, 'calendar.json'), { ...calendar, ...edition, terms: calendar.terms.map(entry => {
        const item = byStart.get(entry.start);
        return item ? { ...entry, schedule: { teaching: item.teaching, exams: !!item.exams, labs: !!item.labs } } : entry;
    }) });
    await packageRooms(dir, out, current.term, mapPlaces);
    return { ...current, semesters };
}

async function packageTerm(dir: string, out: string, index: FactTerms, teachingTerm: string) {
    const from = join(dir, 'teaching', teachingTerm);
    const to = join(out, 'teaching', teachingTerm);
    const term = await read<TeachingTerm>(join(from, 'term.json'));
    const timetable = index.teaching.includes(teachingTerm);
    if (term.term !== teachingTerm || timetable !== (term.observed_at !== null) || !term.weeks.length) {
        throw new Error('semester clock disagrees with timetable evidence');
    }
    await mkdir(to, { recursive: true });
    for (const file of ['term.json', 'periods.json']) await copyFile(join(from, file), join(to, file));
    let classes: TeachingClass[] = [], meetings: TeachingMeeting[] = [];
    if (timetable) {
        classes = await read<TeachingClass[]>(join(from, 'classes.json'));
        meetings = await read<TeachingMeeting[]>(join(from, 'meetings.json'));
        if (!classes.length || !meetings.length) throw new Error('empty public timetable');
        for (const file of ['classes.json', 'meetings.json']) await copyFile(join(from, file), join(to, file));
        const byClass = new Map(classes.map(c => [c.id, [] as TeachingMeeting[]]));
        for (const meeting of meetings) for (const id of meeting.classes) byClass.get(id)?.push(meeting);
        for (const c of classes) await write(join(to, 'classes', c.id + '.json'), { class: c, meetings: byClass.get(c.id) });
    }
    const examTerm = index.exams.includes(teachingTerm) ? teachingTerm : undefined;
    if (examTerm) {
        const examFrom = join(dir, 'exams', examTerm);
        const exams = await read<Exam[]>(join(examFrom, 'exams.json'));
        const versions = await read<Array<ExamVersion & { changes: Omit<ExamChange, 'version'>[] }>>(join(examFrom, 'history.json'));
        const history = versions.map(({ changes: _, ...version }) => version);
        const changes: ExamChange[] = versions.flatMap(version => version.changes.map(change => ({ ...change, version: version.id })));
        const sources = await read<ExamSource[]>(join(examFrom, 'sources.json'));
        const { at: checked } = await read<{ at: string }>(join(examFrom, 'checked.json'));
        const examTo = join(out, 'exams', examTerm);
        await mkdir(examTo, { recursive: true });
        await copyFile(join(examFrom, 'exams.json'), join(examTo, 'exams.json'));
        await write(join(examTo, 'changes.json'), changes);
        const examClasses = [...new Set([...exams.flatMap(exam => exam.classes), ...changes.map(change => change.class)])];
        await write(join(examTo, 'index.json'), { classes: examClasses, sources, checked, history });
        for (const klass of examClasses) await write(join(examTo, 'classes', klass + '.json'), {
            exams: exams.filter(exam => exam.classes.includes(klass)), changes: changes.filter(change => change.class === klass),
        });
    }
    // Labs sit on the teaching term's own weeks, so only that term's are packaged: one file for all, one per class.
    const labTerm = index.labs.includes(teachingTerm) ? teachingTerm : undefined;
    if (labTerm) { const labs = await read<Lab[]>(join(dir, 'labs', labTerm, 'labs.json')); const labTo = join(out, 'labs', labTerm); await write(join(labTo, 'labs.json'), labs); const labClasses = [...new Set(labs.flatMap(lab => lab.classes))]; await write(join(labTo, 'index.json'), { classes: labClasses }); for (const c of labClasses) await write(join(labTo, 'classes', c + '.json'), { labs: labs.filter(lab => lab.classes.includes(c)) }); }
    const roomTerm = teachingTerm;
    if (!index.rooms?.includes(roomTerm)) throw new Error('the semester is missing its room index');
    const roomFrom = join(dir, 'rooms', roomTerm);
    const roomTo = join(out, 'rooms', roomTerm);
    await mkdir(roomTo, { recursive: true });
    for (const file of await readdir(roomFrom)) await copyFile(join(roomFrom, file), join(roomTo, file));
    return { term, start: term.weeks[0]!.start, teaching: teachingTerm, classes, meetings, exams: examTerm, labs: labTerm, rooms: roomTerm };
}

async function packageRooms(dir: string, out: string, term: TeachingTerm, mapPlaces: MapPlace[]) {
    const roomTerm = term.term;
    const rawRooms = await read<any[]>(join(dir, 'places', 'rooms.json'));
    const places = new Map(mapPlaces.map(place => [place.id, place]));
    const rooms: Room[] = rawRooms.flatMap(raw => {
        const map = places.get(raw.id);
        // A room the map has not drawn is still a room: the teaching office says where it is.
        if (!map) {
            const name = String(raw.names?.[0] ?? raw.id.slice(raw.id.indexOf(':') + 1)).replace(/[－—–]/g, '-');
            // The name knows the building better than the office's grouping: 教东-101 is room 101 of 教东, a building of its own.
            const written = /^([^-()（）]+)-([^()（）]+)$/.exec(name);
            const building = written ? written[1]! : !raw.building || raw.building === '无楼号' ? '其他' : String(raw.building);
            const number = written ? written[2]! : name.startsWith(building) ? name.slice(building.length).replace(/^-/, '') || name : name;
            return [{ id: raw.id, building, floor: String(raw.floor ?? ''), number, campus: raw.campus, kinds: raw.kinds ?? [], names: raw.names ?? [], listed: raw.listed ?? false, seats: raw.seats }];
        }
        if (map.kind !== 'room') throw new Error(`a teaching room is not a room on the map: ${raw.id}`);

        let ancestor = map.parent ? places.get(map.parent) : undefined;
        let floor = '';
        while (ancestor && ancestor.kind !== 'building') {
            if (ancestor.kind === 'floor') floor = ancestor.id.slice(ancestor.id.lastIndexOf('/') + 1);
            ancestor = ancestor.parent ? places.get(ancestor.parent) : undefined;
        }
        if (!ancestor) throw new Error(`mapped room has no building ancestor: ${map.id}`);
        const building = ancestor.id.slice(ancestor.id.indexOf('/') + 1);
        const title = String(map.name ?? map.names?.[0] ?? raw.name ?? map.id.slice(map.id.lastIndexOf('/') + 1)).replace(/[－—–]/g, '-');
        const number = title.startsWith(building + '-') ? title.slice(building.length + 1) : title;
        return [{ id: raw.id, building, floor, number, campus: ancestor.id.slice(0, ancestor.id.indexOf('/')), kinds: raw.kinds ?? [], names: raw.names ?? [], listed: raw.listed ?? false, seats: raw.seats, exam_seats: raw.exam_seats }];
    });
    const buildingsById = new Map<string, Building>();
    for (const place of mapPlaces.filter(item => item.kind === 'building')) {
        const slash = place.id.indexOf('/');
        buildingsById.set(place.id, { id: place.id.slice(slash + 1), campus: place.id.slice(0, slash), floors: [] });
    }
    for (const room of rooms) {
        const building = buildingsById.get(`${room.campus}/${room.building}`);
        if (building && !building.floors.includes(room.floor)) building.floors.push(room.floor);
    }
    await write(join(out, 'rooms', 'index.json'), { term: roomTerm, weeks: term.weeks, periods: await read<TeachingPeriod[]>(join(dir, 'teaching', roomTerm, 'periods.json')), rooms, buildings: [...buildingsById.values()], campuses: [...new Set(rooms.map(room => room.campus))].map(id => ({ id, aliases: [] } satisfies Campus)) });
}
