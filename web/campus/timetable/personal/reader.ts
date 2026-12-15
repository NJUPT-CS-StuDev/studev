import { DATA_RELEASE } from '@/world/config';
import { loadExamRecord, loadExams, loadMeetings } from '@/world/data';
import { empty, type Plan, type Projection } from './model';

function read<T>(request: object, file?: ArrayBuffer): Promise<T> {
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

export async function project({ courses, exams }: Plan): Promise<Projection> {
    if (!courses && !exams) return empty;
    const compare = Boolean(exams && DATA_RELEASE.exams);
    const [catalog, record, meetings] = await Promise.all([
        compare ? loadExams().catch(() => null) : null,
        compare ? loadExamRecord('').catch(() => null) : null,
        courses ? loadMeetings().catch(() => null) : [],
    ]);
    const result = await read<Projection>({ kind: 'project', meetings: meetings ?? [], exams: catalog,
        seats: [...(exams?.rows ?? []), ...(exams?.added ?? [])], lessons: courses?.rows ?? [] });
    return { ...result, coursesPending: meetings === null, checked: catalog && record?.checked };
}
