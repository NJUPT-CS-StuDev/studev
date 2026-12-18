import { calendarRequest } from '../model/calendar';
import type { TeachingTerm, TeachingPeriod, ExamPlaceTime, Exam, TeachingMeeting } from '@/world/facts';
import { taskIdeas, type Suggestion } from '@/world/suggestions';
import { empty, type Plan, type Projection, type Seat, type Related } from '@/world/plan';

export function read<T>(request: object, file?: ArrayBuffer): Promise<T> {
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./reader.worker.ts', import.meta.url), { type: 'module' });
        const stop = () => { window.clearTimeout(timer); worker.terminate(); };
        const failed = () => { stop(); reject(new Error('无法在本机读取，请重新选择文件或刷新重试。')); };
        const timer = window.setTimeout(failed, 30_000);
        worker.onerror = failed;
        worker.onmessage = ({ data }) => {
            stop();
            if (data.error) reject(new Error(data.error)); else resolve(data);
        };
        worker.postMessage({ request, file }, file ? [file] : []);
    });
}

export async function calendarFile(...params: Parameters<typeof calendarRequest>) {
    return (await read<{ text: string }>(calendarRequest(...params))).text;
}

export function suggestions(...params: Parameters<typeof taskIdeas>) {
    return read<Suggestion[]>(taskIdeas(...params));
}

export async function labPrompt(term: string, classId?: string) {
    return (await read<{ text: string }>({ kind: 'labprompt', term, class: classId })).text;
}

export function parseLabs(semester: TeachingTerm, periods: TeachingPeriod[], previous: Plan, input: string) {
    return read<ImportDraft>({ kind: 'labs', term: semester.term, semester, periods, previous, at: new Date().toISOString() },
        new TextEncoder().encode(input).buffer);
}

export type Kind = 'courses' | 'exams';
export interface ImportChange {
    kind: 'added' | 'changed' | 'removed' | 'manual' | 'merged' | 'kept';
    before: number | null; after: number | null; hidden: boolean; recheck: boolean;
}
export interface ImportDraft { next: Plan; changes: ImportChange[] }

export async function parse(kind: Kind, file: File, term: string, plan: Plan): Promise<ImportDraft> {
    if (!file.size || file.size > 5 * 1024 * 1024) throw new Error('请选择不超过 5 MB 的教务原文件。');
    const bytes = await file.arrayBuffer();
    const at = new Date().toISOString();
    return read<ImportDraft>({ kind, term, at, previous: plan }, bytes);
}

/** All optional comparisons use inputs already present on this device. */
export function project({ courses, exams }: Plan, meetings: TeachingMeeting[], catalog: Exam[] | null, reference: Exam[] = []): Promise<Projection> {
    if (!courses && !exams) return Promise.resolve(empty);
    return read<Projection>({ kind: 'project', meetings, exams: catalog,
        personal: exams, reference, lessons: courses?.rows ?? [] });
}

export function attend(previous: Plan, exams: Exam[], changes: Record<string, boolean>) {
    const choices = Object.fromEntries(exams.filter(e => Object.hasOwn(changes, e.id)).map(e =>
        [e.id, { attend: changes[e.id], revision: (e.review ?? e.revisit)?.revision }]));
    return read<Plan>({ kind: 'attend', previous, choices });
}

export function forgetExams(previous: Plan) {
    return read<Plan>({ kind: 'forgetexams', previous });
}

export function manual(term: string, previous: Plan, index?: number, seat?: Seat) {
    return read<Plan>({ kind: 'manual', term, previous, index, seat });
}

export function review(term: string, previous: Plan, exam: Exam, slot?: ExamPlaceTime) {
    const choice = slot && { slot, at: new Date().toISOString(), revision: exam.review?.revision };
    return read<Plan>({ kind: 'review', term, previous, id: exam.id, choice });
}

export function related(meetings: TeachingMeeting[], exams: Exam[], catalog?: Exam[]) {
    return read<Related>({ kind: 'related', meetings, exams, catalog });
}
