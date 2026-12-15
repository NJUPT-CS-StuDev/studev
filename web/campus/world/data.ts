// Everything the three entries read from one campus release, fetched once per page.
import type { Exam, ExamChange, ExamSource, ExamVersion, Lab, Room, RoomDay, TeachingClass, TeachingMeeting, TeachingPeriod, TeachingWeek } from '@/world/facts';
import { DATA_RELEASE, SCHOOL_YEAR, semesterOn } from '@/world/config';
import { momentNow } from './time';
import type { AcademicTerm, ScheduleRef } from './semester';
import { validDay, validTime } from './semester';
import { fetchJson, NetworkUnavailable } from '@/world/fetch';
import type { CourseMaterials } from '@/world/materials';

const base = () => DATA_RELEASE.base;
const once = <T>(load: () => Promise<T>) => {
    let value: Promise<T> | null = null;
    return () => value ??= load().catch(error => { value = null; throw error; });
};

export interface CalendarTerm {
    schedule?: ScheduleRef;
    number: number; start: string; end: string; weeks: number;
    break: { name: string; start: string; end: string } | null;
    holidays: { name: string; start: string; end: string }[];
    events: { name: string; start: string; end: string }[];
}
export interface MorningRun {
    required: number; start: string; end: string; time: [string, string];
    bonus: [number, number][]; fail_score: number | null; source: string;
    xianlin: { route: [string, string]; metres: number; male_minutes: number; female_minutes: number; start_scan_end: string | null; end_scan_end: string | null } | null;
    makeup?: { start: string | null; end: string | null; weeks: [number, number] | null; time: [string, string]; source: string };
}
export interface RoomIndex { term: string; weeks: TeachingWeek[]; periods: TeachingPeriod[]; rooms: Room[] }

/** A malformed response is an unreadable source. Never cache a partial class as an empty one. */
function rows<T>(values: T[], valid: (value: T) => boolean): T[] {
    if (!Array.isArray(values) || !values.every(valid)) throw new Error('日程数据不完整');
    return values;
}
const named = (row: { id: string; course: { name: string }; classes: string[] }) =>
    typeof row?.id === 'string' && typeof row.course?.name === 'string' && Array.isArray(row.classes);
const dated = (row: Exam | Lab) => named(row) && validDay(row.date)
    && validTime(row.start) && validTime(row.end) && row.start < row.end && typeof row.location === 'string';
export const meetings = (values: TeachingMeeting[]) => rows(values, m => named(m) && typeof m.teaching_class?.id === 'string'
    && Array.isArray(m.teachers) && m.teachers.every(t => typeof t?.name === 'string' && Array.isArray(t.weeks))
    && Array.isArray(m.weeks) && Array.isArray(m.periods) && m.periods.length === 2 && m.weekday >= 1 && m.weekday <= 7);
const exams = (values: Exam[]) => rows<Exam>(values, dated);
const labs = (values: Lab[]) => rows(values, l => dated(l) && Array.isArray(l.teachers) && Array.isArray(l.periods));

export const loadRuns = once(async () => {
    const runs = await fetchJson<Record<string, MorningRun>>(`${base()}/morning-run.json`);
    if (!runs || typeof runs !== 'object' || Array.isArray(runs)) throw new Error('早锻炼安排不完整');
    for (const rule of Object.values(runs)) {
        if (!validDay(rule?.start) || !validDay(rule.end) || rule.start > rule.end || !Array.isArray(rule.time)
            || rule.time.length !== 2 || !rule.time.every(validTime) || !Array.isArray(rule.bonus)
            || (rule.makeup && (!Array.isArray(rule.makeup.time) || !rule.makeup.time.every(validTime)))) throw new Error('早锻炼安排不完整');
    }
    return runs;
});
export const loadRoomIndex = once(() => fetchJson<RoomIndex>(`${base()}/rooms/index.json`));
export const loadMaterials = once(() => fetchJson<CourseMaterials[]>(`${base()}/materials.json`));

/**
 * How a class's exams came to be what they are: every change seen, the sheets they were read from,
 * and when the teaching office's site was last looked at, published or not.
 */
export interface ExamRecord { changes: ExamChange[]; sources: ExamSource[]; checked: string | null; history: ExamVersion[] }

// A class file is the small online projection of the same semester catalogue.
// A first offline visit may have only the catalogue. Invalid data and HTTP
// errors stay visible, and a missing history is never reported as unchanged.
async function classRows<T extends { classes: string[] }>(id: string, slice: () => Promise<T[]>, catalogue: () => Promise<T[]>) {
    const filter = async () => (await catalogue()).filter(row => row.classes.includes(id));
    const [read, alternate] = globalThis.navigator?.onLine === false ? [filter, slice] : [slice, filter];
    try { return await read(); }
    catch (error) {
        if (!(error instanceof NetworkUnavailable)) throw error;
        return alternate();
    }
}

/** A release may contain several clocks. Each one owns every cache keyed by a class. */
function academic(clock: AcademicTerm) {
    const idTerm = clock.term.term;
    const { exams: examsPublished, labs: labsPublished } = clock;
    const timetablePublished = clock.term.observed_at !== null;
    function teaching() {
        if (!timetablePublished) throw new Error('本学期暂无班级课表');
        return `${base()}/teaching/${idTerm}`;
    }
    const loadClasses = once(async () => fetchJson<TeachingClass[]>(`${teaching()}/classes.json`).then(values =>
        rows(values, c => typeof c?.id === 'string' && typeof c.name === 'string' && Array.isArray(c.practice))));
    const loadMeetings = once(async () => fetchJson<TeachingMeeting[]>(`${teaching()}/meetings.json`).then(meetings));
    const classFiles = new Map<string, Promise<TeachingMeeting[]>>();
    const loadClassMeetings = async (id: string) => {
        let file = classFiles.get(id);
        if (!file) {
            const url = `${teaching()}/classes/${encodeURIComponent(id)}.json`;
            file = classRows(id, async () => meetings((await fetchJson<{ meetings: TeachingMeeting[] }>(url)).meetings), async () => {
                if (!(await loadClasses()).some(c => c.id === id)) throw new Error('未找到这个班级');
                return loadMeetings();
            }).catch(error => { classFiles.delete(id); throw error; });
            classFiles.set(id, file);
        }
        return file;
    };

    /** A class's exams; a class with none has no file. */
    const loadExams = once(() => examsPublished ? fetchJson<Exam[]>(`${base()}/exams/${idTerm}/exams.json`).then(exams) : Promise.resolve([] as Exam[]));
    const examIndex = once(() => examsPublished ? fetchJson<{ classes: string[]; sources: ExamSource[]; checked: string | null; history: ExamVersion[] }>(`${base()}/exams/${idTerm}/index.json`).then(value => ({
        ...value, classes: rows(value.classes, c => typeof c === 'string'), sources: rows(value.sources, f => typeof f?.file === 'string'),
        history: rows(value.history, v => typeof v?.id === 'string' && Array.isArray(v.files)),
    })) : Promise.resolve({ classes: [] as string[], sources: [] as ExamSource[], checked: null as string | null, history: [] as ExamVersion[] }));
    const classExamFiles = new Map<string, Promise<{ exams: Exam[]; changes: ExamChange[] }>>();
    function classExamFile(id: string) {
        let file = classExamFiles.get(id);
        if (!file) {
            file = fetchJson<{ exams: Exam[]; changes: ExamChange[] }>(`${base()}/exams/${idTerm}/classes/${encodeURIComponent(id)}.json`)
                .then(value => ({ exams: exams(value.exams), changes: rows(value.changes, c => !!c?.course && typeof c.version === 'string') }))
                .catch(error => { classExamFiles.delete(id); throw error; });
            classExamFiles.set(id, file);
        }
        return file;
    }
    const loadExamRecord = async (id: string | null): Promise<ExamRecord> => {
        const { classes, sources, checked, history } = await examIndex();
        if (!id || !classes.includes(id)) return { changes: [], sources, checked, history };
        return { changes: (await classExamFile(id)).changes, sources, checked, history };
    };
    const loadClassExams = async (id: string): Promise<Exam[]> => {
        const { classes } = await examIndex();
        if (!classes.includes(id)) return [];
        return classRows(id, async () => (await classExamFile(id)).exams, loadExams);
    };

    /** Every lab sitting of the term: for a course, a teacher or a room. */
    const loadLabs = once(() => labsPublished ? fetchJson<Lab[]>(`${base()}/labs/${idTerm}/labs.json`).then(labs) : Promise.resolve([] as Lab[]));
    const labIndex = once(() => labsPublished ? fetchJson<{ classes: string[] }>(`${base()}/labs/${idTerm}/index.json`) : Promise.resolve({ classes: [] as string[] }));
    /** A class's lab sittings; a class with none has no file. */
    const loadClassLabs = async (id: string): Promise<Lab[]> => {
        if (!(await labIndex()).classes.includes(id)) return [];
        const url = `${base()}/labs/${idTerm}/classes/${encodeURIComponent(id)}.json`;
        return classRows(id, async () => labs((await fetchJson<{ labs: Lab[] }>(url)).labs), loadLabs);
    };
    return { ...clock, timetablePublished, examsPublished, loadClasses, loadMeetings, loadClassMeetings,
        loadExams, loadExamRecord, loadClassExams, loadLabs, loadClassLabs };
}

const sources = new Map(SCHOOL_YEAR.map(item => [item.term.term, academic(item)]));
export function academicData(id = semesterOn(momentNow().date).term.term) {
    const data = sources.get(id);
    if (!data) throw new Error('所选学期不在当前学年');
    return data;
}
export const loadClasses = () => academicData().loadClasses();
export const loadMeetings = () => academicData().loadMeetings();

const days = new Map<string, Promise<RoomDay | null>>();
/** Who is in which room on a date; null outside the published days. */
export const loadRoomDay = (date: string) => {
    let day = days.get(date);
    if (!day) days.set(date, day = fetch(`${base()}/rooms/${semesterOn(date).term.term}/${date}.json`, { signal: AbortSignal.timeout(10_000) }).then(response => {
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`教室状态请求失败: HTTP ${response.status}`);
        return response.json() as Promise<RoomDay>;
    }).catch(error => { days.delete(date); throw error; }));
    return day;
};
