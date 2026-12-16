import {
    version, base, built_at, teaching, exams, labs, rooms, map_version, data_version, knowledge_version,
    map_base, knowledge_base, search_base, texts_base, formats,
} from '../../../.data/campus-release.json';
import { bindGuide } from './edition';
import * as bundle from '../../../.data/campus-release.json';
import product from '../../../product.json';
import { readYear, validYear, semesterAt, type AcademicYear } from './semester';
import { momentNow } from './time';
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
interface Snapshot { release: CampusPointer; year: AcademicYear }

declare const __ACADEMIC_YEAR__: AcademicYear;
const packaged: Snapshot = { release: local, year: __ACADEMIC_YEAR__ };
if (!validYear(packaged.year, local)) throw new Error('invalid academic year in app package');

function older(a: CampusPointer, b: CampusPointer) {
    const order = Date.parse(a.built_at) - Date.parse(b.built_at);
    return order < 0 || order === 0 && a.version < b.version;
}

function kept(): Snapshot | undefined {
    try {
        const value = JSON.parse(localStorage.getItem(CAMPUS_RELEASE_CACHE) ?? 'null');
        // Earlier readers cached the clocks alone. Re-read that release rather than restoring withdrawn text.
        if (value?.entry === entry && readable(value.release) && value.year?.guide && validYear(value.year, value.release)
            && !older(value.release, packaged.release)) return { release: value.release, year: value.year };
    } catch { /* Site storage can be disabled. */ }
}
const installed = (browser && !import.meta.env.DEV && kept()) || packaged;
let discovering: ReturnType<typeof discoverCampus> | undefined;
function latestCampusRelease() {
    return discovering ??= discoverCampus();
}
function discoverCampus() {
    const signal = AbortSignal.timeout(4000);
    const pointer = fetch(entry, { signal }).then(async response => {
        if (!response.ok) return;
        const release: unknown = await response.json();
        return readable(release) ? release : undefined;
    }).catch(() => undefined);
    const snapshot = pointer.then(async release => {
        if (!release) return;
        const previous = kept() ?? installed;
        if (previous.release.version === release.version || older(release, previous.release)) return previous;
        const base = new URL(release.base, product.campusOrigin).href;
        const year = await readYear(base, release, signal);
        const snapshot = { release, year };
        try { localStorage.setItem(CAMPUS_RELEASE_CACHE, JSON.stringify({ entry, ...snapshot })); } catch { /* Keep the active snapshot in memory. */ }
        return snapshot;
    }).catch(() => undefined).finally(() => { discovering = undefined; });
    return { pointer, snapshot };
}
// Only race the preload. Once a new release is known, read its calendar and both
// semesters together under the original timeout. Old data URLs may already be gone.
const opensCampus = browser && !import.meta.env.DEV && navigator.onLine && document.querySelector('link[data-campus-entry]');
const discovery = opensCampus ? latestCampusRelease() : undefined;
const ready = discovery && await Promise.race([discovery.pointer, new Promise<undefined>(resolve => setTimeout(resolve, 320))]);
const selected = (discovery && ready && await discovery.snapshot) ?? installed;
bindGuide(selected.year.guide);
export const SCHOOL_YEAR = selected.year.semesters;
export const SCHOOL_CALENDAR = selected.year.calendar;
export const semesterOn = (date: string) => semesterAt(SCHOOL_YEAR, date);
export const SEMESTER = semesterOn(momentNow().date);
export const DATA_RELEASE: CampusPointer = browser ? releaseAt(selected.release, dataOrigin, import.meta.env.DEV) : selected.release;
/** A new release cannot navigate away from drafts or a personal import preview. */
export async function checkCampusUpdate() {
    if (!browser || import.meta.env.DEV || !navigator.onLine) return;
    const next = (await latestCampusRelease().snapshot)?.release;
    // Published versions are immutable. Only the loader rewrites their paths into absolute URLs.
    if (!next || next.version === selected.release.version || next.version === available) return;
    available = next.version;
    window.dispatchEvent(new CustomEvent('studev:campus-update', { detail: next.version }));
}
if (browser && !import.meta.env.DEV) {
    const check = () => void checkCampusUpdate();
    setInterval(check, 10 * 60_000);
    window.addEventListener('online', check);
    window.addEventListener('focus', check);
    if (discovery && !ready) void checkCampusUpdate();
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
