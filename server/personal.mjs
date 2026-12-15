import { fail, response } from './common.mjs';

const valid = condition => { if (!condition) fail(400, 'SCHEDULE_INVALID', '个人日程格式有误，请检查学期并重新导入。'); };
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const exact = (value, fields) => record(value) && Object.keys(value).every(key => fields.includes(key));
const text = (s, max = 120) => typeof s === 'string' && s.length > 0 && s.length <= max && !/[\u0000-\u001f]/.test(s);
const date = s => text(s, 10) && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const time = s => text(s, 5) && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);
const positive = (x, max) => Number.isInteger(x) && x > 0 && x <= max;
const list = (v, max) => Array.isArray(v) && v.length <= max;
const stamped = s => text(s, 30) && date(s.slice(0, 10)) &&
  /^.{10}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?Z$/.test(s);
const slot = (x, manual) => date(x.date) && time(x.start) && time(x.end) && x.start < x.end &&
  (manual && x.campus === '' || text(x.campus, 40)) && (manual && x.location === '' || text(x.location));
const revision = s => text(s, 48) && /^personal\/review\/[a-f0-9]{1,32}$/.test(s);
const confirmation = (c, manual) => exact(c, ['at', 'revision', 'slot']) && stamped(c.at) &&
  revision(c.revision) &&
  exact(c.slot, ['campus', 'location', 'date', 'start', 'end']) && slot(c.slot, manual);
const seat = (x, manual) => exact(x, ['name', 'code', 'date', 'start', 'end', 'campus', 'location', 'confirmation']) &&
  text(x.name) && (manual && x.code === '' || text(x.code, 40)) && slot(x, manual) &&
  (x.confirmation === undefined || confirmation(x.confirmation, manual));
const binding = value => exact(value, ['id', 'group', 'code']) &&
  text(value.id, 64) && text(value.group, 80) && (value.code === undefined || text(value.code, 40)) &&
  (/^[0-9a-f]{16}$/i.test(value.id) && /^teaching-class\/(?:[0-9a-f]{16}){1,2}$/i.test(value.group) ||
    /^personal\/lesson\/[0-9a-f]{1,32}$/.test(value.id) && /^personal\/group\/[0-9a-f]{1,32}$/.test(value.group));
const lesson = x => exact(x, ['name', 'teacher', 'campus', 'location', 'weekday', 'periods', 'weeks', 'binding']) &&
  (x.binding === undefined || binding(x.binding)) &&
  text(x.name) && (x.teacher === '' || text(x.teacher, 180)) && (x.campus === '' || text(x.campus, 40)) &&
  (x.location === '' || text(x.location)) && positive(x.weekday, 7) &&
  list(x.periods, 2) && x.periods.length === 2 && x.periods.every(p => positive(p, 20)) && x.periods[0] <= x.periods[1] &&
  list(x.weeks, 30) && x.weeks.length && x.weeks.every((w, i) => positive(w, 30) && (!i || w > x.weeks[i - 1]));
const identifier = s => text(s, 160) && /^[a-zA-Z0-9:/_.-]+$/.test(s) && !['__proto__', 'constructor', 'prototype'].includes(s);

function validatePlan(plan, term) {
  valid(exact(plan, ['courses', 'exams', 'last']));
  const { courses, exams, last } = plan;
  if (exams !== undefined) {
    valid(exact(exams, ['at', 'rows', 'added', 'skip', 'dismissed']) && list(exams.rows, 100));
    if (exams.added !== undefined) valid(list(exams.added, 100) && exams.added.every(x => seat(x, true)));
    if (exams.rows.length) valid(stamped(exams.at) && exams.rows.every(x => seat(x, false)));
    else valid(exams.at === undefined && exams.added?.length);
    const sittings = new Set();
    const years = term.split('-').slice(0, 2);
    for (const row of [...exams.rows, ...exams.added ?? []]) {
      const own = new Set();
      for (const entry of row.confirmation ? [row, row.confirmation.slot] : [row]) {
        valid(years.includes(entry.date.slice(0, 4)));
        const id = [row.code ? row.code.toUpperCase() : 'name/' + row.name, entry.date, entry.start, entry.end, entry.campus, entry.location]
          .map(x => x.replace(/\s/g, '').replace(/[－–—]/g, '-').replace(/（/g, '(').replace(/）/g, ')').replace(/：/g, ':')).join('\0');
        valid(!sittings.has(id));
        own.add(id);
      }
      for (const id of own) sittings.add(id);
    }
    if (exams.skip !== undefined) valid(list(exams.skip, 200) && exams.skip.every(identifier));
    if (exams.dismissed !== undefined) valid(record(exams.dismissed) &&
      Object.entries(exams.dismissed).every(([id, value]) => exams.skip?.includes(id) && revision(value)));
  }
  if (courses !== undefined) valid(exact(courses, ['at', 'rows']) && stamped(courses.at) && list(courses.rows, 240) &&
    courses.rows.length && courses.rows.every(lesson));
  if (last !== undefined) valid(record(last) && Object.keys(last).length <= 240 && Object.entries(last).every(([id, end]) =>
    identifier(id) && exact(end, ['date', 'period', 'name']) && date(end.date) && positive(end.period, 20) && text(end.name)));
}

// Missing parts are untouched. A null part removes only that part, null changes clears the term.
// The revision survives a clear, so a device coming back online cannot silently resurrect it.
export async function personalSchedule(repo, account, input) {
  const fields = ['courses', 'exams', 'last'];
  valid(exact(input, ['account', 'term', 'changes', 'revision']) && input.account === account &&
    text(input.term, 11) && /^20\d\d-20\d\d-[123]$/.test(input.term));
  const [year, nextYear] = input.term.split('-').map(Number);
  valid(nextYear === year + 1);
  const prefix = 'personal/' + account + '/' + input.term;
  // Term values are replaceable. A listing provides both the latest revision and
  // any earlier value left by a request interrupted after its conditional write.
  const keys = await repo.list(prefix + '/');
  const key = keys.at(-1);
  const current = key ? await repo.get(key) : { revision: 0, plan: null };
  if (!current) fail(409, 'SCHEDULE_CHANGED', '云端日程已更新，请重新核对。');
  if (keys.length > 1) await Promise.all(keys.slice(0, -1).map(old => repo.remove(old)));
  if (!Object.hasOwn(input, 'changes')) return response(current);
  if (input.revision !== current.revision) fail(409, 'SCHEDULE_CHANGED', '云端日程已更新，请先核对两端内容。');
  let plan = null;
  if (input.changes !== null) {
    valid(exact(input.changes, fields) && Object.keys(input.changes).length > 0);
    const merged = { ...current.plan };
    for (const [key, value] of Object.entries(input.changes)) {
      if (value === null) delete merged[key];
      else merged[key] = value;
    }
    validatePlan(merged, input.term);
    if (Object.keys(merged).length) plan = merged;
  }
  await repo.throttle('personal', account, 30);
  // Reserve the next revision atomically, keeping only the current record.
  const saved = await repo.append(prefix, { plan }, current.revision);
  if (key) await repo.remove(key);
  return response(saved);
}
