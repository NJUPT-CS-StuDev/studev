import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { packageFacts, type FactTerms } from './package-facts';
import type { Exam, ExamChange, ExamVersion, Room, Building, TeachingClass, TeachingMeeting } from '../../web/campus/world/facts';

const tempRoot = process.platform === 'win32' ? 'D:/Temp/codex' : '/tmp/codex';
const read = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, 'utf8')) as T;
let taskDir: string, input: string, output: string;
let terms: FactTerms;
let release: { map_base: string; data_version: string; teaching: string; exams: string | null; labs: string | null; rooms: string };
let places: Array<{ id: string; kind: string; parent?: string; names?: string[] }>;
beforeAll(async () => {
    await mkdir(tempRoot, { recursive: true });
    taskDir = await mkdtemp(join(tempRoot, 'web-contract-tests-'));
    output = join(taskDir, 'package');
    release = await read('.data/campus-release.json');
    input = process.env.DATA_DIR?.trim() || join('.data', release.data_version);
    places = await read(join('public', release.map_base, '仙林/entities.json'));
    terms = await read(join(input, 'index.json'));
    const compiled = await packageFacts(input, output, terms, places);
    expect(compiled.teaching).toBe(release.teaching);
    expect(compiled.semesters.map(t => t.teaching)).toEqual((await readdir(join(input, 'teaching'))).sort());
});
afterAll(async () => {
    if (taskDir && resolve(taskDir).startsWith(resolve(tempRoot) + sep)) await rm(taskDir, { recursive: true, force: true });
});

describe('the production map and data package contract', () => {
    it('includes one complete guidance edition without changing the published school calendar', async () => {
        const { guide, help, terms: clocks, ...facts } = await read<{ guide: Record<string, unknown>; help: unknown; terms: { schedule?: unknown }[] }>(join(output, 'calendar.json'));
        const { help: authored = {}, ...body } = await read<Record<string, unknown>>('campus/guide.json');
        expect(guide).toEqual(body);
        expect(help).toEqual(authored);
        expect({ ...facts, terms: clocks.map(({ schedule: _, ...entry }) => entry) }).toEqual(await read(join(input, 'calendar.json')));
    });
    it('copies real teaching facts and room days byte for byte', async () => {
        for (const id of await readdir(join(input, 'teaching'))) {
            const files = ['term', 'periods', ...(terms.teaching.includes(id) ? ['classes', 'meetings'] : [])].map(name => `teaching/${id}/${name}.json`);
            const days = await readdir(join(input, 'rooms', id));
            files.push(...days.map(day => `rooms/${id}/${day}`));
            for (const path of files) expect(Buffer.compare(await readFile(join(output, path)), await readFile(join(input, path)))).toBe(0);
        }
    });
    it('exposes real class shards only when the office supplies a timetable', async () => {
        for (const id of await readdir(join(input, 'teaching'))) {
            if (!terms.teaching.includes(id)) {
                const files = await readdir(join(output, 'teaching', id));
                expect(files.sort()).toEqual(['periods.json', 'term.json']);
                continue;
            }
            const classes = await read<TeachingClass[]>(join(input, `teaching/${id}/classes.json`));
            const meetings = await read<TeachingMeeting[]>(join(input, `teaching/${id}/meetings.json`));
            for (const klass of classes.filter(item => ['B240402', 'B250105', 'B230402'].includes(item.id))) {
                expect(await read(join(output, `teaching/${id}/classes/${klass.id}.json`))).toEqual({ class: klass, meetings: meetings.filter(meeting => meeting.classes.includes(klass.id)) });
            }
        }
    });
    it('publishes exam shards independently from class timetables', async () => {
        if (!terms.exams.length) expect(await readdir(output)).not.toContain('exams');
        for (const id of terms.exams) {
            const exams = await read<Exam[]>(join(input, `exams/${id}/exams.json`));
            const history = await read<Array<ExamVersion & { changes: Omit<ExamChange, 'version'>[] }>>(join(input, `exams/${id}/history.json`));
            const changes = history.flatMap(version => version.changes.map(change => ({ ...change, version: version.id })));
            const index = await read<{ classes: string[]; history: ExamVersion[] }>(join(output, `exams/${id}/index.json`));
            expect(index.history).toEqual(history.map(({ changes: _, ...version }) => version));
            expect(await read(join(output, `exams/${id}/changes.json`))).toEqual(changes);
            for (const klass of index.classes) expect(JSON.stringify(await read(join(output, `exams/${id}/classes/${klass}.json`)))).toBe(JSON.stringify({ exams: exams.filter(exam => exam.classes.includes(klass)), changes: changes.filter(change => change.class === klass) }));
        }
    });
    it('keeps every listed room, uses map parents where the map has it and preserves partitioned classroom numbers', async () => {
        const index = await read<{ rooms: Room[]; buildings: Building[] }>(join(output, 'rooms/index.json'));
        const source = await read<Room[]>(join(input, 'places/rooms.json'));
        const mapped = new Set(places.filter(place => place.kind === 'room').map(place => place.id));
        expect(index.rooms.map(room => room.id).sort()).toEqual(source.map(room => room.id).sort());
        for (const room of index.rooms.filter(room => mapped.has(room.id))) expect(index.buildings.some(building => building.id === room.building && building.campus === room.campus)).toBe(true);
        for (const number of ['213-1', '312-1', '412-1']) expect(index.rooms.find(room => room.id === `仙林/教3-${number}`)).toMatchObject({ building: '教3', number, floor: number.slice(0, 1) });
    });
});
