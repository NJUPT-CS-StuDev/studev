// Each task and settings section is independently versioned. A deletion competes by time like any other edit.

/** Tasks, one by one. */
export function mergeTasks(mine, theirs) {
    const merged = new Map(mine.map(task => [task.id, task]));
    for (const task of theirs) {
        const kept = merged.get(task.id);
        if (!kept || task.modified > kept.modified) merged.set(task.id, task);
    }
    return [...merged.values()].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

/** Only account settings travel between devices. Local preferences have no sync timestamp. */
export const SECTIONS = ['class', 'campus', 'timetable', 'examAttendance', 'examReminders', 'labs', 'layers', 'hiddenLayers', 'events', 'run', 'hints'];

// A part with no time it was changed counts as changed at the start of time: it travels, and any part changed at a
// known time wins over it.
export const INITIAL_MODIFIED = '1970-01-01T00:00:00.000Z';
export function initialModified(settings) {
    const modified = { ...settings.modified };
    for (const section of SECTIONS) if (settings[section] !== undefined && !modified[section]) modified[section] = INITIAL_MODIFIED;
    return modified;
}

/** Upgrade the one plan stored before semester selection. New writes always use a term key. */
export function migrateRuns(value) {
    if (!Array.isArray(value?.days)) return value;
    const { term, ...plan } = value;
    if (typeof term === 'string' && /^\d{4}-\d{4}-[12]$/.test(term)) return { [term]: plan };
    const first = plan.days.find(day => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day));
    if (!first) return {};
    const month = Number(first.slice(5, 7));
    const year = Number(first.slice(0, 4)) - Number(month < 8);
    return { [`${year}-${year + 1}-${month >= 2 && month < 8 ? 2 : 1}`]: plan };
}

// Changes to different semesters commute, including edits made while a device was offline.
function mergeRuns(left, right, kept) {
    if (!left?.value || !right?.value) return { ...kept, value: migrateRuns(kept.value) };
    const a = migrateRuns(left.value), b = migrateRuns(right.value);
    const entries = new Set([...Object.keys(a), ...Object.keys(b)]);
    const value = {};
    for (const term of entries) {
        if (!/^\d{4}-\d{4}-[12]$/.test(term)) continue;
        const x = a[term], y = b[term];
        if (!x && !y) continue;
        value[term] = !x ? y : !y ? x : (y.modified ?? right.modified) > (x.modified ?? left.modified) ? y : x;
    }
    return { ...kept, value };
}

/** Settings, part by part: `{ [part]: { value, modified } }`, a value of null being a part cleared. */
export function mergeSettings(mine, theirs) {
    const merged = {};
    for (const section of SECTIONS) {
        const left = mine?.[section], right = theirs?.[section];
        const kept = !left ? right : !right ? left : right.modified > left.modified ? right : left;
        if (kept) merged[section] = section === 'run' ? mergeRuns(left, right, kept) : kept;
    }
    return merged;
}
