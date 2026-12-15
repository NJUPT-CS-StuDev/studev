import {
    version, base, built_at, teaching, exams, labs, rooms, map_version, data_version, knowledge_version,
    map_base, knowledge_base, search_base, texts_base, formats,
} from '../../../.data/campus-release.json';
import * as bundle from '../../../.data/campus-release.json';
import product from '../../../product.json';
import { readSemester, validSemester, type Semester } from './semester';
import { PRODUCT_CONFIG } from './product';
import { readsV5Formats } from './formats';
import { CAMPUS_POINTER_V5_PATH, V5_BROWSER_RELEASE_CACHE, releaseAt, validV5Release, type CampusPointer } from './release';

/** A release this build can read: valid, and in the encodings it reads. */
const readable = (value: unknown): value is CampusPointer => validV5Release(value) && readsV5Formats(value.formats);

export const CAMPUS_RELEASE_CACHE = V5_BROWSER_RELEASE_CACHE;
// The offline resource inventories belong to the service worker. Keeping them
// out of this module removes hundreds of kilobytes from each campus entry.
const { twin, search_stable_base } = bundle as unknown as Partial<CampusPointer>;
const local = {
    version, base, built_at, teaching, exams, labs, rooms, map_version, data_version, knowledge_version,
    map_base, knowledge_base, search_base, texts_base, formats, twin, search_stable_base,
};
if (!readable(local)) throw new Error('the web bundle requires v5 campus data');
const browser = typeof window !== 'undefined';
const entry = new URL(CAMPUS_POINTER_V5_PATH, product.campusOrigin).href;
const dataOrigin = import.meta.env.DEV ? (browser ? location.origin : product.origin) : product.campusOrigin;
let available: string | undefined;
interface Snapshot { release: CampusPointer; semester: Semester }

declare const __SEMESTER__: Semester;
const packaged = { release: local, semester: __SEMESTER__ };
if (!validSemester(packaged.semester, teaching)) throw new Error('invalid semester in app package');

function kept(): Snapshot | undefined {
    try {
        const value = JSON.parse(localStorage.getItem(CAMPUS_RELEASE_CACHE) ?? 'null');
        if (value?.entry === entry && readable(value.release) && validSemester(value.semester, value.release.teaching)
            && value.release.built_at >= local.built_at) return { release: value.release, semester: value.semester };
    } catch { /* Site storage can be disabled. */ }
}
const installed = (browser && !import.meta.env.DEV && kept()) || packaged;
let discovering: Promise<Snapshot | undefined> | undefined;
function latestCampusRelease(): Promise<Snapshot | undefined> {
    return discovering ??= discoverCampus().finally(() => { discovering = undefined; });
}
async function discoverCampus(): Promise<Snapshot | undefined> {
    try {
        const signal = AbortSignal.timeout(4000);
        const response = await fetch(entry, { signal });
        if (!response.ok) return;
        const release: unknown = await response.json();
        if (!readable(release)) return;
        const previous = kept() ?? installed;
        if (previous.release.version === release.version) return previous;
        const base = new URL(release.base, product.campusOrigin).href;
        const semester = await readSemester(base, release.teaching, signal).catch(() =>
            previous.semester.term.term === release.teaching ? previous.semester : undefined);
        if (!semester) return;
        const snapshot = { release, semester };
        try { localStorage.setItem(CAMPUS_RELEASE_CACHE, JSON.stringify({ entry, ...snapshot })); } catch { /* Keep the active snapshot in memory. */ }
        return snapshot;
    } catch { return undefined; }
}
// Reuse a fresh preload, but a failing campus host must not hold the timetable hostage.
const opensCampus = browser && !import.meta.env.DEV && navigator.onLine && document.querySelector('link[data-campus-entry]');
const discovery = opensCampus ? latestCampusRelease() : undefined;
const opening = discovery && await Promise.race([discovery, new Promise<undefined>(resolve => setTimeout(resolve, 320))]);
const selected = opening ?? installed;
export const SEMESTER = selected.semester;
export const DATA_RELEASE: CampusPointer = browser ? releaseAt(selected.release, dataOrigin, import.meta.env.DEV) : selected.release;
const snapshot = (r: CampusPointer) => JSON.stringify([r.version, r.base, r.map_base, r.knowledge_base, r.search_base]);
/** A new release cannot navigate away from drafts or a personal import preview. */
export async function checkCampusUpdate() {
    if (!browser || import.meta.env.DEV || !navigator.onLine) return;
    const next = (await latestCampusRelease())?.release;
    if (!next) return;
    const key = snapshot(next);
    if (key === snapshot(DATA_RELEASE) || key === available) return;
    available = key;
    window.dispatchEvent(new CustomEvent('studev:campus-update', { detail: next.version }));
}
if (browser && !import.meta.env.DEV) {
    const check = () => void checkCampusUpdate();
    setInterval(check, 10 * 60_000);
    window.addEventListener('online', check);
    window.addEventListener('focus', check);
    if (discovery && !opening) void checkCampusUpdate();
    if (!opensCampus) {
        if ('requestIdleCallback' in window) requestIdleCallback(check, { timeout: 2000 });
        else setTimeout(check, 1000);
    }
}

export const APP_CONFIG = {
    ...PRODUCT_CONFIG,
    PAGE_TITLE: '校园查询',
    get DATA_URLS() { const release = DATA_RELEASE; return {
        SEARCH: release.search_base,
        TEXTS: release.texts_base,
        TIMETABLE: `${release.base}/teaching/${release.teaching}`,
        COURSE_PLANS: `${release.base}/entities/information.json`,
        TEACHING_CLASSES: `${release.base}/entities/agent.json`,
        EXAMS: `${release.base}/exams/${release.exams}`,
        CLASSROOMS: `${release.base}/rooms`,
    }; },
};
