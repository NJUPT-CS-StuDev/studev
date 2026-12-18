// Freeze the website's answers for both native clients from the installed campus release.
import { navigation } from './navigation';
import { readFileSync, writeFileSync } from 'node:fs';
import { sunAt } from '@/map/model/sun';
import { campusFrame } from '@/map/model/frame';
import { PRODUCT_CONFIG } from '@/world/product';
import { courseIdentity, linkedCourse, sameCourse, customMeetings, parseWeeks, personalCourseName, type CustomCourse } from '@/world/courses';
import { courseTones, timelineTones } from '@/timetable/model/courseColors';
import { attendingLabs, labCourseKey, labSheet, personalLabs } from '@/world/labs';
import { offWeekLessons } from '@/timetable/model/weekPattern';
import { moveTask, parseQuickTask, reminderAt, taskGroup, taskOrder, type Task, type TaskGroup } from '@/world/tasks';
import { availableSlots } from '@/world/planning';
import { taskIdeas } from '@/world/suggestions';
import { localRequest } from '@/world/localRequest';
import { mergeTasks, mergeSettings, settingsOf, settingsTaken } from '@/world/sync';
import { initialModified } from '../../server/contract/merge.mjs';
import type { Preferences } from '@/world/preferences';
import { preferenceKey, type EventPreferences } from '@/world/schedule';
import { dueOn } from '@/world/events';
import { weekFrame } from '@/world/week';
import { addDays, momentNow } from '@/world/time';
import { glanceDay, glanceDue, glanceExams, glanceNextChange, glanceTerm, glanceWeek } from '@/world/glance';
import { readTimeline, schedulingTool, taskProposal, toolArguments } from '@/world/tools';
import tools from '../../server/contract/tools.json';
import { chatGroups, titleOf } from '@/ai/chats';
import { Completion, completionRequest, type Situation } from '../../server/contract/assistant.mjs';
import { findPlaces, placeMeant, placesAround } from '@/world/find';
import { stepsLine, stepsOf } from '@/ai/steps';
import { remembered } from '@/ai/memory';
import { kindCounts, materialsSaid, type CourseMaterials } from '@/world/materials';
import { courseSaid, curriculumSaid, scheduleSaid, weeksText } from '@/world/answers';
import type { CurriculumCourse, Knowledge } from '@/world/knowledge';
import { createHash } from 'node:crypto';
import { addressError, endpoint } from '@/ai/model';
import { append as threadAppend, chain as threadChain, choose as threadChoose, emptyThread, lineage, path as threadPath, siblings, tip, type Thread } from '@/ai/thread';
import { finish, affected, endOf } from '@/world/plan';
import { classExam, examAttendance as roster } from '@/world/examAttendance';
import { EXAM_REMINDERS, examReminderMinutes } from '@/timetable/model/calendar';
import { practiceName, practiceProgress, practiceResourceName, practiceTeachers } from '@/world/practice';
import { changeLines, examHistory, historyGroups, examImpact, examTime, examVersionSeen, examVersionTime } from '@/world/exams';
import { clusters, eventsOn, holidayMap, lastLesson, layers, meetingAround, nextEvent, nextLesson, overlapping, sharingSlot, planRuns, runTally, weekShown, type EventKind, type Timeline } from '@/world/events';
import { compactPlace, courseName, courseShort, roomLabel } from '@/world/names';
import { isClassroom, makeRoomReader } from '@/world/rooms';
import { recommendations } from '@/world/recommendations';
import { openingStatus } from '@/world/hours';
import { labelRule } from '@/map/model/labels';
import { placeFloor, routeContext, routingPlace } from '@/world/routes';
import type { Place } from '@/world/space';
import type { CalendarTerm, ExamRecord, MorningRun, RoomIndex } from '@/world/data';
import type { TeachingMeeting, TeachingPeriod, TeachingTerm, Exam, ExamChange, ExamVersion, ExamSource, Lab, RoomDay, Practice } from '@/world/facts';

const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const campusTimes = ['2026-11-16T15:59:59Z', '2026-11-16T16:00:00Z', '2026-12-31T16:00:00Z', '2026-11-17T00:00:00Z', '2026-03-08T10:30:00Z']
    .map(instant => ({ instant, now: momentNow(new Date(instant)) }));
const release = read<{ version: string; map_base: string; teaching: string; exams?: string; labs: string }>('.data/campus-release.json');
await navigation(release.map_base);
const base = `public/data/${release.version}`;
const examIndex = read<{ sources: ExamSource[]; checked: string | null; history: ExamVersion[] }>(`${base}/exams/${release.exams}/index.json`);
const examChanges = read<ExamChange[]>(`${base}/exams/${release.exams}/changes.json`);
const releasedExams = read<Exam[]>(`${base}/exams/${release.exams}/exams.json`);
const exampleExam = releasedExams[0]!;
const exampleSlot = { date: exampleExam.date, start: exampleExam.start, end: exampleExam.end, campus: exampleExam.campus, location: exampleExam.location, teacher: exampleExam.teacher, students: exampleExam.students, note: exampleExam.note };
// Boundary inputs use a released sitting; they are comparisons for tests, never published arrangements.
const comparedChanges: ExamChange[] = [
    { version: 'comparison', observed: '2026-11-17T00:01:00+00:00', class: exampleExam.classes[0]!, course: exampleExam.course, change: 'changed', before: [exampleSlot], after: [{ ...exampleSlot, date: addDays(exampleSlot.date, 1) }] },
    { version: 'comparison', observed: '2026-11-17T00:01:00+00:00', class: exampleExam.classes[0]!, course: exampleExam.course, change: 'changed', before: [exampleSlot], after: [{ ...exampleSlot, location: releasedExams.find(exam => exam.location !== exampleSlot.location)!.location }] },
    { version: 'comparison', observed: '2026-11-17T00:01:00+00:00', class: exampleExam.classes[0]!, course: exampleExam.course, change: 'changed', before: [exampleSlot], after: [{ ...exampleSlot, note: exampleSlot.note ? null : '携带有效证件' }] },
    { version: 'comparison', observed: '2026-11-17T00:01:00+00:00', class: exampleExam.classes[0]!, course: exampleExam.course, change: 'removed', before: [exampleSlot], after: null },
];
const examHistoryCases = {
    comparisons: comparedChanges.map(change => ({ change, lines: changeLines(change) })),
    times: ['2026-11-04', '2026-11-17T00:01:00+00:00', '2026-11-16T16:01:00+00:00'].map(value => ({ value, text: examTime(value) })),
    classes: [...new Set(['B240402', ...examChanges.slice(0, 1).map(change => change.class)])].map(klass => {
        const record: ExamRecord = { ...examIndex, changes: examChanges.filter(change => change.class === klass) };
        return { klass, record, groups: historyGroups(examHistory(record)).map(group => group.map(v => v.id)), versions: examHistory(record).map(version => ({ id: version.id, time: examVersionTime(version), seen: examVersionSeen(version), impact: examImpact(version.baseline, version.changes), changes: version.changes.map(change => ({ course: change.course.name, kind: change.change, lines: changeLines(change) })) })) };
    }),
};
const term = read<TeachingTerm>(`${base}/teaching/${release.teaching}/term.json`);
const periods = read<TeachingPeriod[]>(`${base}/teaching/${release.teaching}/periods.json`);
const calendar = read<{ terms: CalendarTerm[] }>(`${base}/calendar.json`).terms;
const run = read<Record<string, MorningRun>>(`${base}/morning-run.json`)[term.term]!;
const holidays = holidayMap(calendar);

const practice = read<{ id: string; practice: Practice[] }[]>(`${base}/teaching/${release.teaching}/classes.json`)
    .find(item => item.id === 'B240402')!.practice.filter(item => item.weeks.length > 0).map(item => ({
        item, title: practiceName(item), teachers: practiceTeachers(item), course: practiceResourceName(item),
        progress: [null, Math.min(...item.weeks) - 1, Math.min(...item.weeks), Math.max(...item.weeks), Math.max(...item.weeks) + 1]
            .map(week => ({ week, text: practiceProgress(item.weeks, week).text })),
    }));
const classes = ['B240402', 'B250105', 'B230402'];
const schedules = classes.map(id => {
    const { meetings } = read<{ meetings: TeachingMeeting[] }>(`${base}/teaching/${release.teaching}/classes/${id}.json`);
    return { class: id, meetings, weeks: [1, 3, 8, 9, 10, 16].map(week => ({ week, cells: offWeekLessons(meetings, week) })) };
});
const line: Timeline = { term, periods, meetings: schedules[0]!.meetings, labs: [], exams: [], holidays, tasks: [], run: { rule: run, days: ['2026-09-08', '2026-09-10', '2026-11-05', '2026-11-09', '2026-12-18'], adjust: 5 } };
const brief = (event: ReturnType<typeof eventsOn>[number]) => ({ kind: event.kind, name: event.name, short: event.short, start: event.start, end: event.end, room: event.room });
const days = ['2026-09-25', '2026-10-01', '2026-10-12', '2026-10-23', '2026-11-05', '2026-11-09', '2026-12-18', '2026-12-21', '2027-01-01'].map(date => ({ date, events: eventsOn(line, date).map(brief) }));
const moments = [{ date: '2026-11-05', min: 13 * 60 + 5 }, { date: '2026-11-05', min: 7 * 60 + 30 }, { date: '2026-11-07', min: 7 * 60 }, { date: '2026-11-08', min: 20 * 60 }, { date: '2027-01-14', min: 22 * 60 }].map(now => ({ now, next: (event => event && brief(event))(nextEvent(line, now)), run: runTally(line.run!, now), plan: planRuns(line.run!, line, now), week: weekShown(line, now) }));
const lastDay = lastLesson(line);
const sharing = ['2026-11-12', '2026-11-19', '2026-11-20'].flatMap(date => eventsOn(line, date).filter(event => event.kind === 'class').map(event => ({ event: event.id, others: sharingSlot(line, event).map(other => other.id) })));
const around = line.meetings.slice(0, 8).flatMap(meeting => ['2026-08-31', '2026-11-09', '2027-01-11'].map(from => ({ meeting: meeting.id, from, date: meetingAround(line, meeting.id, from)?.date ?? null })));
const index = read<RoomIndex>(`${base}/rooms/index.json`);
const reader = makeRoomReader(periods);
const roomDays = ['2026-11-05', '2026-11-09'].map(date => read<RoomDay>(`${base}/rooms/${index.term}/${date}.json`));
const sampleRooms = index.rooms.filter(isClassroom).filter((_, position) => position % 9 === 0);
const rooms = roomDays.flatMap(day => [7 * 60 + 30, 8 * 60 + 10, 12 * 60, 13 * 60 + 5, 19 * 60, 22 * 60].flatMap(min => sampleRooms.map(room => {
    const state = reader(day, room.id, min);
    return { date: day.date, min, room: room.id, tier: state.tier, busy: state.busy, until: state.until, minutes: state.minutes };
})));
const colours = [
    { code: '  js101\u00a0', name: '忽略课程名' }, { code: 'A\tB', name: '保留代码内部空白' },
    { code: null, name: '\ufeff 😀课程\u3000' }, { code: ' ', name: '  两个\t\n空格  ' },
    { code: '\u001c', name: '不折叠非 ECMAScript 空白' }, { code: 'ß', name: '统一大小写' },
].map(course => ({ course, identity: courseIdentity({ course }) }));
const tones = schedules.map(schedule => ({ class: schedule.class, tones: Object.fromEntries(courseTones(schedule.meetings)) }));
const names = ['操作系统基础', '计算机通信与网络（双语）', '习近平新时代中国特色社会主义思想概论', '仙林/教4-309', '仙林/图书馆-201', '翻转课堂线上自学'].map(value => ({ value, course: courseName(value), short: courseShort(value), room: roomLabel(value) }));
const compactPlaces = ['计科楼-401/403', '计科楼-401/403/405/407', '计科楼-306', 'T1-101', '教2-305', '计科楼'].map(value => ({ value, compact: compactPlace(value) }));
const attendanceExams = releasedExams.slice(0, 3);
const [firstKey, secondKey, thirdKey] = attendanceExams.map(classExam);
const examAttendance = [
    {}, { [firstKey!]: false }, { [secondKey!]: true, [thirdKey!]: false },
].map(choices => {
    const { attending, skipped } = roster(attendanceExams, choices);
    return { choices, attending: attending.map(exam => exam.id), skipped: skipped.map(exam => exam.id) };
});
const lastClasses = line.meetings.filter(m => m.weeks.length > 2).map(meeting => {
    const week = meeting.weeks[Math.floor(meeting.weeks.length / 2)]!;
    const date = addDays(term.weeks.find(w => w.week === week)!.start, meeting.weekday - 1);
    const group = meeting.teaching_class.id, end = endOf(meeting, date);
    const retained = finish(term, line.meetings, { [group]: end }).filter(m => m.teaching_class.id === group);
    return { group, end, later: affected(term, line.meetings, holidays, group, end), kept: retained.map(m => ({ id: m.id, weeks: m.weeks })) };
});
const examReminders = EXAM_REMINDERS.flatMap(({ key }) => [8 * 60, 13 * 60 + 30, 18 * 60 + 30].map(start => ({ key, start, minutes: examReminderMinutes(key, start) })));
const placeRows = JSON.parse(readFileSync(`public${release.map_base}/仙林/entities.json`, 'utf8')) as Place[];
const hourFacts = JSON.parse(readFileSync(`public/data/${release.version}/hours.json`, 'utf8')) as Record<string, { hours: Place['hours'] }>;
// The buildings and places of the campus, as home suggestions choose among them, and how each entity is named on the map.
const places = placeRows.filter(place => (place.kind === 'building' || place.kind === 'place') && place.id.startsWith('仙林/')).map(place => ({ ...place, ...(hourFacts[place.id] ? { hours: hourFacts[place.id]!.hours } : {}) }));
const placeById = new Map(placeRows.map(place => [place.id, place]));
const routing = [
    ['仙林/教1-102', '仙林/教1-101'], ['仙林/教1-101', '仙林/教1-201'],
    ['仙林/教1-101', '仙林/教2-101'], ['仙林/教1-101', '仙林/教1/2'],
    ['仙林/教1/2', '仙林/教1-201'],
].map(([from, to]) => {
    const start = placeById.get(from!)!, destination = placeById.get(to!)!, context = routeContext(start, destination, placeById);
    return { from, to, sourceAccess: routingPlace(start, placeById).id, targetAccess: context.access.id,
        withinBuilding: context.withinBuilding, indoorDestination: context.indoorDestination,
        building: context.building, fromFloor: placeFloor(start) ?? null, toFloor: context.floor ?? null,
        arrival: context.arrival, fromLocation: context.fromLocation, location: context.location, continuation: context.continuation };
});
// The map's entities as far as naming and finding them needs, for Android to read without the data release.
const entities = placeRows.filter(place => ['campus', 'area', 'building', 'place', 'floor', 'room'].includes(place.kind))
    .map(({ id, kind, parent, names, centre, category, group, tier, floor, sources, routing }) => ({ id, kind, ...(parent ? { parent } : {}), names, ...(centre ? { centre } : {}), ...(category ? { category } : {}), ...(group ? { group } : {}), ...(tier ? { tier } : {}), ...(floor ? { floor } : {}), sources, routing }));
const labels = placeRows.filter(place => place.kind === 'building' || place.kind === 'place').map(place => ({ id: place.id, rule: labelRule(place, placeById), teaching: place.kind === 'building' ? labelRule(place, placeById, true) : null }));
// Nearest first from the middle of the campus, as the map reads it when one's own place is not known.
const from = placeById.get(PRODUCT_CONFIG.CAMPUS.id)!.centre as [number, number];
const recommend = [1, 3, 6, 7].flatMap(day => [6, 8, 12, 15, 17, 18, 20, 23].map(hour => ({ day, hour, minute: 30, expected: recommendations(places, { day, hour, minute: 30 }, from).map(({ place, status }) => ({ id: place.id, state: status.state })) })));
const hoursCases = [{ week: { '5': [['08:00', '12:00'], ['13:30', '17:00']] } }, { week: { '7': [['22:00', '02:00']] } }, { week: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(day => [String(day), [['00:00', '00:00']]])) }].flatMap(hours => [[5, 8, 0], [5, 11, 40], [5, 12, 0], [5, 13, 30], [1, 1, 50], [1, 2, 0], [7, 22, 0], [3, 12, 0]].map(([day, hour, minute]) => ({ hours, day, minute: hour! * 60 + minute!, state: openingStatus(hours as Place['hours'], { day: day!, hour: hour!, minute: minute! }).state })));
// Labs: a class whose lab takes a lecture's slot, one on a day off, and what hiding or adding a course does to them.
// B240402 has two labs at once on 11-09 and a lab starting halfway through a lecture on 12-07.
const labClass = 'B240402';
const labMeetings = read<{ meetings: TeachingMeeting[] }>(`${base}/teaching/${release.teaching}/classes/${labClass}.json`).meetings;
const classLabs = read<{ labs: Lab[] }>(`${base}/labs/${release.labs}/classes/${labClass}.json`).labs;
const everyLab = read<Lab[]>(`${base}/labs/${release.labs}/labs.json`);
const examined = classLabs.filter(lab => !holidays.has(lab.date))[1]!;
const labExam = { id: 'x', classes: [labClass], course: examined.course, teacher: null, campus: null, location: '教3－303', room: null, date: examined.date, start: examined.start, end: examined.end, students: null, note: null, source: 'x.xlsx', kind: 'event', subtype: 'exam' } as unknown as Exam;
const labLine: Timeline = { term, periods, meetings: labMeetings, labs: classLabs, exams: [labExam], holidays, tasks: [], run: null };
const labBrief = (event: ReturnType<typeof eventsOn>[number]) => ({ ...brief(event), id: event.id, lab: event.lab?.id ?? null });
const orders: (readonly EventKind[])[] = [['exam', 'lab', 'class', 'run'], ['class', 'run', 'exam', 'lab']];
const dayOff = everyLab.find(lab => holidays.has(lab.date))!;
const offLine: Timeline = { ...labLine, labs: [dayOff], exams: [] };
// A course taken with another class: its lessons, and that class's labs among others'.
const other = 'B260424';
const added = read<{ meetings: TeachingMeeting[] }>(`${base}/teaching/${release.teaching}/classes/${other}.json`).meetings.filter(meeting => everyLab.some(lab => courseIdentity(lab) === courseIdentity(meeting) && lab.classes.includes(other)));
const nearby = everyLab.filter(lab => lab.classes.some(name => name.startsWith('B2604'))).slice(0, 80);
const labs = {
    class: labClass, meetings: labMeetings, labs: classLabs, exam: labExam,
    days: [...new Set(classLabs.map(lab => lab.date))].map(date => {
        const events = eventsOn(labLine, date);
        return {
            date, events: events.map(labBrief),
            alongside: events.map(event => overlapping(labLine, event).map(other => other.id)),
            layers: orders.map(order => layers(events, order).map(item => ({ id: item.event.id, under: item.under }))),
            clusters: orders.map(order => clusters(events, order).map(run => ({ front: run.front.id, events: run.events.map(event => event.id), start: run.start, end: run.end }))),
        };
    }),
    dayOff: { lab: dayOff, events: eventsOn(offLine, dayOff.date).map(labBrief) },
    moments: classLabs.slice(0, 3).map(lab => ({ date: lab.date, min: 7 * 60 })).map(now => ({ now, next: (event => event ? labBrief(event) : null)(nextEvent(labLine, now)) })),
    tones: Object.fromEntries(timelineTones(labLine)), last: lastLesson(labLine),
    personal: [
        { extraClasses: [] as string[], all: [] as Lab[] },
        { extraClasses: [...new Set(added.flatMap(meeting => meeting.classes))], all: nearby },
    ].map(test => ({ ...test, expected: personalLabs(classLabs, test.extraClasses, test.all).map(lab => lab.id) })),
    choices: [
        {}, { off: [labSheet(classLabs[0]!)] }, { drop: [labCourseKey(classLabs[0]!)] }, { skip: classLabs.slice(0, 3).map(lab => lab.id) },
    ].map(choices => ({ choices, expected: attendingLabs(classLabs, choices).map(lab => lab.id) })),
};
// Tasks: on the line where they have a time, due where they have only a day, grouped and ordered for the list.
const taskNow = { date: '2026-11-09', min: 16 * 60 };
const taskList: Task[] = [
    { id: 'a', title: '交毛概作业', date: '2026-11-10', start: 14 * 60, remind: [15, 1440], modified: 'm' },
    { id: 'b', title: '复习计网', date: '2026-11-09', start: 10 * 60, end: 11 * 60 + 30, due: { date: '2026-11-13', time: 23 * 60 + 59, remind: [60, 1440] }, priority: 3, modified: 'm' },
    { id: 'c', title: '毛概两个作业', due: { date: '2026-11-13', remind: [480] }, priority: 2, modified: 'm' },
    { id: 'd', title: '读论文', modified: 'm' },
    { id: 'e', title: '第一步', parent: 'b', date: '2026-11-09', start: 9 * 60, modified: 'm' },
    { id: 'f', title: '过期的', due: { date: '2026-11-01' }, modified: 'm' },
    { id: 'g', title: '下个月', date: '2026-12-20', start: 0, remind: [60], modified: 'm' },
];
const quickCourses = [...new Map(labMeetings.map(meeting => [courseIdentity(meeting), { identity: courseIdentity(meeting), names: [courseName(meeting.course.name), courseShort(meeting.course.name)] }])).values()];
const localReader = new WebAssembly.Instance(new WebAssembly.Module(readFileSync('core/target/wasm32-unknown-unknown/release/studev_core.wasm')));
const taskLine: Timeline = { ...labLine, tasks: taskList };
const tasks = {
    now: taskNow, list: taskList,
    days: ['2026-11-09', '2026-11-10', '2026-11-13'].map(date => ({ date, events: eventsOn(taskLine, date).map(labBrief), due: dueOn(taskLine, date).map(task => task.id), layers: layers(eventsOn(taskLine, date)).map(item => ({ id: item.event.id, under: item.under })) })),
    groups: taskList.map(task => ({ id: task.id, group: taskGroup(task, taskNow) })),
    order: [...taskList].sort(taskOrder).map(task => task.id),
    reminders: taskList.flatMap(task => (task.remind ?? []).map(remind => ({ id: task.id, remind, at: reminderAt(task, remind) }))),
    courses: quickCourses,
    sync: {
        mine: [{ id: 'a', title: '本机较新', modified: '2026-11-13T02:00:00.000Z' }, { id: 'b', title: '本机较旧', modified: '2026-11-13T01:00:00.000Z' }, { id: 'c', title: '同时', modified: '2026-11-13T01:00:00.000Z' }],
        theirs: [{ id: 'a', title: '别处较旧', modified: '2026-11-13T01:00:00.000Z' }, { id: 'b', title: '别处删了', modified: '2026-11-13T03:00:00.000Z', deleted: true as const }, { id: 'c', title: '别处同时', modified: '2026-11-13T01:00:00.000Z' }, { id: '0', title: '别处新加', modified: '2026-11-13T00:00:00.000Z' }],
        merged: [] as Task[],
        stamps: ['2026-11-13T01:00:00Z', '2026-11-13T01:00:00.5Z', '2026-11-13T01:00:00.123456Z'].map(at => ({ at, stamp: new Date(at).toISOString() })),
    },
    suggestions: [{ now: { date: '2026-09-10', min: 600 }, setAside: [] as string[] }, { now: { date: '2026-10-01', min: 600 }, setAside: [] as string[] }, { now: { date: '2026-11-09', min: 600 }, setAside: [] as string[] }, { now: { date: '2026-11-09', min: 600 }, setAside: ['lab:' + classLabs.filter(lab => lab.date >= '2026-11-09')[0]!.id] }]
        .map(test => ({ ...test, expected: localRequest(localReader, taskIdeas(taskLine, test.now.date, test.setAside)) })),
    nextLessons: [...new Set(labMeetings.map(meeting => courseIdentity(meeting)))].slice(0, 6).flatMap(course => [{ date: '2026-11-09', min: 934 }, { date: '2026-11-09', min: 935 }, { date: '2026-11-09', min: 600 }, { date: '2026-11-13', min: 1200 }, { date: '2027-01-30', min: 600 }]
        .map(at => { const next = nextLesson(taskLine, course, at, courseIdentity); return { course, now: at, next: next && { date: next.date, start: next.start, id: next.id } }; })),
    manual: [{ ...taskList[2]!, order: 1 }, { ...taskList[3]!, order: 0 }, ...taskList.filter((_, at) => at !== 2 && at !== 3)].sort(taskOrder).map(task => task.id),
    moves: ([['d', 'today', 0], ['c', 'tomorrow', 1], ['a', 'tomorrow', 0], ['b', 'someday', 0], ['a', 'later', 0], ['g', 'today', 5]] as [string, TaskGroup, number][]).map(([id, group, index]) => {
        const shown = taskList.filter(task => !task.parent && !task.done && taskGroup(task, taskNow) === group).sort(taskOrder);
        return { id, group, index, shown: shown.map(task => task.id), changed: moveTask(taskList.find(task => task.id === id)!, group, index, shown, taskNow) };
    }),
    parse: ['明天 14:00 交毛概作业', '下周五 毛概两个作业', '今天下午3点 复习计网', '周一晚上8点半 开会', '读论文', '周日 洗衣服', '中午12点 吃饭', '周五23:59前交报告', '明天18:00截止交作业',
        '大后天交实验报告', '今晚8点 背单词', '明早7点半跑步', '3天后 还书', '两周后 期中', '下下周三 答辩', '周末 大扫除', '这周六 聚餐', '11月20日 体测', '12/1 交论文', '25号 交电费', '十二号 开会',
        '月底前 交材料', '晚上8点到10点 自习', '14:00-16:00 实验课', '下午2点到4点半 社团', '3点15 打电话', '三点 开组会', '9am 早会', '有一点难的作业', '周五前 交作业 !!!', '复习 #计网 明天', '复习 #操作系统 !高',
        '1个月后 续费', '2月3日 返校', '2026-12-31 跨年', '明天早上8点 签到', '周三ddl 大作业', '第3-4节 上课'].map(input => ({ input, result: parseQuickTask(input, { date: '2026-11-12', min: 600 }, quickCourses) })),
};
tasks.sync.merged = mergeTasks(tasks.sync.mine, tasks.sync.theirs);
const scheduleDate = '2026-11-09';
const scheduleNow = { date: scheduleDate, min: 480 };
const scheduled = eventsOn(labLine, scheduleDate);
const slotRequest = { from: scheduleDate, to: scheduleDate, minutes: 30, earliest: 590, latest: 685 };
const semantics = {
    tools,
    toolTimeline: readTimeline(taskLine, scheduleDate, '2026-11-13'),
    toolSlots: schedulingTool(taskLine, { from: scheduleDate, to: scheduleDate, minutes: 30, task_id: 'b' }, scheduleNow),
    proposals: [
        { title: '新增报告', date: '2026-11-12', start: 1410, end: 1440, due_date: '2026-11-13', due_time: 1439 },
        { id: 'b', title: '移动复习', date: '2026-11-12', start: 600, end: 660 },
        { title: '仅截止', due_date: '2026-11-14' },
        { id: 'b', title: '标为完成', done: true },
    ].map(args => ({ args, expected: taskProposal(toolArguments('propose_task', args), taskLine.tasks) })),
    frames: [[], [{ id: 'early', title: '早起', date: scheduleDate, start: 0, end: 30, modified: 'm' }, { id: 'late', title: '晚间复习', date: scheduleDate, start: 1410, modified: 'm' }]].map(tasks => ({ tasks, expected: weekFrame(eventsOn({ ...labLine, tasks }, scheduleDate), 0, true).bounds })),
    dueReminders: taskList.flatMap(task => (task.due?.remind ?? []).map(remind => ({ id: task.id, remind, at: reminderAt(task, remind, 'due') }))),
    scheduleDate, now: scheduleNow, request: slotRequest,
    cases: ['must', 'prefer', 'allow', 'layer-only'].map(mode => {
        const preferences: EventPreferences = Object.fromEntries(scheduled.map((event, i) => [preferenceKey(event, term.term), mode === 'layer-only' ? { layer: i + 1 } : { avoid: mode as 'must' | 'prefer' | 'allow' }]));
        const personal = { ...labLine, preferences };
        return { mode, preferences, events: eventsOn(personal, scheduleDate).map(event => ({ id: event.id, avoid: event.avoid, layer: event.layer })),
            layers: layers(eventsOn(personal, scheduleDate)).map(item => ({ id: item.event.id, under: item.under })),
            slots: availableSlots(personal, slotRequest, scheduleNow).slice(0, 4) };
    }),
};
// One's own courses become meetings; a name of one's own follows a course into its labs and exams.
const ownCourse: CustomCourse = { id: 'x1', name: '金工实习', days: [1, 3], periods: [1, 4], weeks: [16], room: '工程训练中心', teacher: '王老师' };
const ownNames = { [courseIdentity(linkedCourse(classLabs[0]!, labMeetings))]: '自己起的名', [courseIdentity(labMeetings.find(meeting => !sameCourse(classLabs[0]!, meeting))!)]: '另一个名' };
const courses = {
    custom: ownCourse,
    meetings: customMeetings(ownCourse).map(meeting => ({ id: meeting.id, teachingClass: meeting.teaching_class.id, name: meeting.course.name, weekday: meeting.weekday, periods: meeting.periods, weeks: meeting.weeks, room: meeting.room, teachers: meeting.teachers.map(teacher => teacher.name) })),
    names: ownNames,
    hidden: (() => {
        const names = { [courseIdentity(linkedCourse(classLabs[0]!, labMeetings))]: '自己的名（老师）' };
        const meetings = labMeetings.filter(meeting => !sameCourse(classLabs[0]!, meeting));
        const personal = { ...labLine, meetings, courseMeetings: labMeetings, names };
        return { meetings, names, date: classLabs[0]!.date, events: eventsOn(personal, classLabs[0]!.date).map(labBrief), tones: Object.fromEntries(timelineTones(personal)) };
    })(),
    renamed: {
        meetings: labMeetings.map(meeting => ({ id: meeting.id, name: personalCourseName(meeting, labMeetings, ownNames) ?? meeting.course.name })),
        labs: classLabs.map(lab => ({ id: lab.id, name: personalCourseName(lab, labMeetings, ownNames) ?? lab.course.name })),
        exams: [labExam].map(exam => ({ id: exam.id, name: personalCourseName(exam, labMeetings, ownNames) ?? exam.course.name })),
    },
    weeks: ['1-16', '1-8,10,12-14', '单1-15', '双 2-16', '3，5、7周', '0-3', '1-20', '9-3', '第一周', '', '16'].map(text => ({ text, weeks: parseWeeks(text, 18) })),
};
// A conversation that branches: a question changed, an answer asked again, back and forth between them.
const threadSteps: ({ op: 'append'; parent: string; id: string; role: 'user' | 'assistant'; content: string } | { op: 'choose'; id: string })[] = [
    { op: 'append', parent: '', id: 'q1', role: 'user', content: '明天有课吗' }, { op: 'append', parent: 'q1', id: 'a1', role: 'assistant', content: '有三节' },
    { op: 'append', parent: 'a1', id: 'q2', role: 'user', content: '几点' }, { op: 'append', parent: 'q2', id: 'a2', role: 'assistant', content: '八点' },
    { op: 'append', parent: 'q1', id: 'a1b', role: 'assistant', content: '有，三节' }, { op: 'choose', id: 'a1' },
    { op: 'append', parent: '', id: 'q1b', role: 'user', content: '后天有课吗' }, { op: 'append', parent: 'q1b', id: 'a3', role: 'assistant', content: '没有' },
    { op: 'choose', id: 'q1' }, { op: 'choose', id: 'a1b' }, { op: 'choose', id: 'missing' },
];
const threadReplay = threadSteps.reduce<{ thread: Thread; frames: unknown[] }>(({ thread, frames }, step) => {
    const next = step.op === 'append' ? threadAppend(thread, step.parent, step.id, { role: step.role, content: step.content }) : threadChoose(thread, step.id);
    return { thread: next, frames: [...frames, { path: threadPath(next).map(node => node.id), tip: tip(next), siblings: Object.fromEntries(next.nodes.map(node => [node.id, siblings(next, node.id)])), lineage: lineage(next, tip(next)).map(node => node.id) }] };
}, { thread: emptyThread(), frames: [] });
// Conversations listed: named by their first question, grouped by the local day they last changed (noon in Nanjing).
const noon = (date: string) => Date.parse(`${date}T12:00:00+08:00`);
const listed = ['2026-11-13', '2026-11-12', '2026-11-09', '2026-10-20', '2026-08-02', '2026-11-13'].map((date, at) => ({ id: `c${at}`, title: at === 5 ? '改过的名字' : '', updated: noon(date) + at, thread: threadChain([{ role: 'user', content: at === 2 ? '  一个很长很长的问题，用来看看名字会不会在二十八个字的地方被截断然后加上省略号 ' : `问题 ${at}` }], [`n${at}`]), proposals: [] }));
const chats = { now: noon('2026-11-13') + 3600000, listed, titles: listed.map(chat => titleOf(chat)), groups: chatGroups(listed, noon('2026-11-13') + 3600000).map(group => [group.name, group.chats.map(chat => chat.id)]) };
// A provider's stream read into a turn the same way on the web and Android, and the same request made of it.
const frame = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}`;
const streams = [
    [frame({ delta: { reasoning_content: '不传' } }), frame({ delta: { content: '我来' } }), ': keep-alive', frame({ delta: { content: '查一下。' } }), frame({ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'free_', arguments: '{"date":' } }] } }), frame({ delta: { tool_calls: [{ index: 0, function: { name: 'rooms', arguments: '"2026-11-14"}' } }] } }), frame({ delta: {}, finish_reason: 'tool_calls' }), 'data: [DONE]'],
    [frame({ delta: { content: '**结论**' } }), frame({ delta: { content: '。' }, finish_reason: 'stop' })],
    [frame({ delta: { content: '半句' } })],
    [frame({ delta: { content: '写到一半' }, finish_reason: 'length' })],
    [frame({ delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'delete_user', arguments: '{}' } }] }, finish_reason: 'tool_calls' })],
    [frame({ delta: { content: '我来查询。<｜DS' } }), frame({ delta: { content: 'ML｜ calls><｜DSML｜ invoke name="read">' }, finish_reason: 'stop' })],
    [frame({ delta: { content: '<|DS' } }), frame({ delta: { content: 'ML| calls>' }, finish_reason: 'stop' })],
    [frame({ delta: { content: '$x <' } }), frame({ delta: { content: ' 5$。' }, finish_reason: 'stop' })],
].map(lines => { const completion = new Completion(); return { lines, pieces: lines.map(line => completion.take(line)), result: completion.result() }; });
const askAt = Date.parse('2026-11-13T16:30:00Z');
// Public teaching time is independent of the chosen class; unknown and known outside term remain distinct.
const situations: Situation[] = [
    { week: 11, class: 'B240402', campus: '仙林', memory: '- 在准备考研\n- 喜欢早上学习' },
    { week: null, class: null, campus: '三牌楼', memory: '' },
    { week: 0, class: null, campus: '仙林', memory: null },
    { week: 12, class: null, campus: '仙林', memory: null },
    { week: 12, class: null, campus: null, memory: null },
    { week: 12, class: 'B240402', campus: null, memory: null },
    { week: 3, class: 'B260424', campus: '仙林', memory: null },
];
const assistantCases = { streams, at: askAt, last: completionRequest('deepseek-flash', [{ role: 'user', content: '明天有课吗' }], situations[0]!, askAt, true), situations: situations.map(situation => ({ situation, request: completionRequest('deepseek-flash', [{ role: 'user', content: '明天有课吗' }], situation, askAt) })),
    addresses: ['https://api.deepseek.com', 'https://example.org/v1/', ' https://example.org/v1/chat/completions ', 'http://example.org', 'https://user:pass@example.org', 'https://example.org?token=x', 'not a URL'].map(base => ({ base, endpoint: endpoint(base), invalid: addressError(base) !== null })) };
// Real timetable choices made before sync existed, then a class change and a cleared lab choice elsewhere.
const oldSettings: Preferences = {
    class: schedules[0]!.class, campus: '三牌楼',
    timetable: { [term.term]: { hidden: [labMeetings[0]!.teaching_class.id], added: [], names: {}, custom: [ownCourse] } },
    examAttendance: { [`${term.term}:${schedules[0]!.class}`]: { [classExam(labExam)]: false } },
    examReminders: [], labs: { off: [], drop: [], skip: [classLabs[0]!.id], classes: [] },
    layers: ['run', 'class', 'lab', 'task', 'exam'], events: { [scheduled[0]!.id]: { avoid: 'allow', layer: 5 } },
    run: { [term.term]: { on: false, days: line.run!.days.slice(0, 2), adjust: 2 } },
    appearance: 'dark', memory: { on: true, text: '- 在准备考研' }, hints: { setAside: [`exam:${labExam.id}`], dragTold: true },
};
const initialSettings = { ...oldSettings, modified: initialModified(oldSettings) };
const settingsMine = settingsOf(initialSettings);
const settingsTheirs = { class: { value: schedules[1]!.class, modified: '2026-11-13T01:00:00.000Z' }, labs: { value: null, modified: '2026-11-13T02:00:00.000Z' }, memory: { value: { on: true, text: '- 在准备考研\n- 喜欢早上自习' }, modified: '2026-11-13T03:00:00.000Z' } };
const settingsMerged = mergeSettings(settingsMine, settingsTheirs);
const settingsSync = { original: oldSettings, initial: settingsMine, theirs: settingsTheirs, merged: settingsMerged, taken: settingsTaken(initialSettings, settingsMerged) };
const thread = { steps: threadSteps, frames: threadReplay.frames, chain: threadPath(threadChain([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }], ['x', 'y'])).map(node => [node.id, node.parent]) };
// Places found by what people call them, and the one a route means.
const finding = { queries: ['仙林校区 教学楼', '仙林校区教三楼', '三牌楼校区 教学楼', '教三', '教三楼', '三食堂', '三食堂门口', '图书馆', '菜鸟驿站', '地铁站', '教3-301', 'luckin', '东门', '麦当劳', '不存在的地方'].map(query => ({ query, found: findPlaces(placeRows, query).map(place => place.id) })),
    around: [['金鹰湖滨天地', '餐饮'], ['教三', '打印'], ['东门', '快递'], ['三食堂', '咖啡茶饮'], ['图书馆', '交通']].map(([near, what]) => ({ near, what, found: placesAround(placeRows, placeById, placeMeant(placeRows, placeById, near!), what!).map(({ place, metres }) => [place.id, metres]) })),
    meant: ['仙林/教3', '教三', '三食堂门口', '咖啡', '不存在的地方'].map(said => { try { return { said, id: placeMeant(placeRows, placeById, said).id }; } catch (failure) { return { said, error: (failure as Error).message }; } }) };
// The calls an answer made, including separate retries and why any attempt failed.
const roomQuery = { date: '2026-11-14', minute: 840, minutes: 120, building: '教三' };
const roomResult = localRequest(localReader, { kind: 'rooms', index, query: roomQuery, usual: '三牌楼',
    day: read<RoomDay>(`${base}/rooms/${index.term}/${roomQuery.date}.json`) });
// This building exists only in Xianlin. A tagged-wire failure must not become the reference answer.
if (!roomResult || typeof roomResult !== 'object' || !('known' in roomResult) || roomResult.known !== true
    || !('campus' in roomResult) || roomResult.campus !== '仙林'
    || !('time' in roomResult) || roomResult.time !== '14:00–16:00'
    || !('rooms' in roomResult) || !Array.isArray(roomResult.rooms)
    || !roomResult.rooms.every(row => row.campus === '仙林')) {
    throw new Error('The released 教三 query must honor the building and exact requested interval.');
}
const stepCalls = [
    { id: 's1', name: 'search', arguments: JSON.stringify({ query: '补考报名', in: '通知' }) }, { id: 's2', name: 'read', arguments: JSON.stringify({ id: '217f18e4a94128cf' }) },
    { id: 's3', name: 'find_place', arguments: JSON.stringify({ query: '教三' }) }, { id: 's4', name: 'route', arguments: JSON.stringify({ from: '教三', to: '图书馆' }) },
    { id: 's5', name: 'timeline', arguments: JSON.stringify({ from: '2026-11-13', to: '2026-11-19' }) }, { id: 's6', name: 'free_rooms', arguments: JSON.stringify(roomQuery) },
    { id: 's7', name: 'suggest_slots', arguments: JSON.stringify({ from: '2026-11-16', to: '2026-11-20', minutes: 60 }) }, { id: 's8', name: 'search', arguments: JSON.stringify({ query: '补考报名', in: '通知' }) },
    { id: 's9', name: 'remember', arguments: JSON.stringify({ fact: '在准备考研' }) }, { id: 's10', name: 'list_tasks', arguments: '{}' }, { id: 's11', name: 'propose_task', arguments: JSON.stringify({ title: '复习高数' }) },
    { id: 's12', name: 'find_place', arguments: JSON.stringify({ query: '火星' }) }, { id: 's13', name: 'search', arguments: '{"query":' },
];
const stepResults: [string, unknown][] = [['s1', [{ id: 'a' }, { id: 'b' }]], ['s2', { title: '关于补考报名的通知' }], ['s3', [{ name: '教3' }]], ['s4', { from: '教3', to: '图书馆', distance_m: 652.4 }], ['s5', []], ['s6', roomResult],
    ['s7', [{}, {}]], ['s8', [{ id: 'a' }]], ['s9', { remembered: true }], ['s10', [{"id":"a","title":"交作业"},{"id":"b","title":"检查作业","parent":"a"},{"id":"c","title":"写总结","done":"2026-11-14T10:00:00.000Z"},{"id":"d","title":"复习","deleted":true}]], ['s12', []], ['s13', { error: '工具参数无效。' }]];
const stepCases = [stepCalls, stepCalls.slice(0, 4)].map(calls => { const results = new Map(stepResults.filter(([id]) => calls.some(call => call.id === id) && (calls.length > 4 || id !== 's4'))); const steps = stepsOf(calls, results); return { calls, results: Object.fromEntries(results), steps, line: stepsLine(steps) }; });
// Remembering: a line each, the same thing again changes nothing, an empty thing is refused.
const memoryCases = [['', '在准备考研'], ['- 在准备考研', ' 在准备考研。 '], ['- 在准备考研\n\n', '喜欢  早上学习'], ['', '   ']].map(([text, fact]) => { try { return { text, fact, next: remembered(text!, fact!) }; } catch (failure) { return { text, fact, error: (failure as Error).message }; } });
// Course materials found by a course's name as the timetable writes it, and said to the AI.
const allMaterials = JSON.parse(readFileSync(`public/data/${release.version}/materials.json`, 'utf8')) as CourseMaterials[];
const materialCases = ['数字电路与逻辑设计B', '高等数学A(上)', '信号与系统 A', '高等数学', '计算机组成原理', '大学物理（上）'].map(course => ({ course, said: materialsSaid(allMaterials, course) }));
const materialCounts = allMaterials.slice(0, 6).map(item => ({ course: item.course, counts: kindCounts(item.items) }));
// What the AI is told about a course, a schedule and a training plan, and where a result's text is kept.
const knowledgeIndex = JSON.parse(readFileSync(`public/data/${release.version}/knowledge/knowledge.json`, 'utf8')) as Knowledge;
const allMeetings = JSON.parse(readFileSync(`public/data/${release.version}/teaching/${release.teaching}/meetings.json`, 'utf8')) as TeachingMeeting[];
const planCourses = JSON.parse(readFileSync(`public/data/${release.version}/curriculum/courses.json`, 'utf8')) as CurriculumCourse[];
const someMeeting = allMeetings.find(meeting => meeting.room && meeting.teachers.length && meeting.classes.length)!;
const answers = {
    weeks: [[1, 2, 3, 5, 7, 8], [1], [], [2, 4, 6], [9, 10, 11, 12, 13, 14, 15, 16]].map(weeks => ({ weeks, text: weeksText(weeks) })),
    keys: ['217f18e4a94128cf', 'topics/数据结构/栈', 'sections/materials/cs-free/B0301152S/x.md#选择 1'].map(id => ({ id, key: /^[0-9a-f]{16}$/.test(id) ? id : createHash('sha256').update(id).digest('hex').slice(0, 16) })),
    course: ['计算机通信与网络', 'JS160201S', '离散', '不存在的课'].map(course => ({ course, said: courseSaid(knowledgeIndex, allMaterials, course) })),
    schedule: [someMeeting.course.name, someMeeting.course.code ?? '', someMeeting.teachers[0]!.name, someMeeting.classes[0]!, (someMeeting.room ?? '').replace(/^[^/:]*[/:]/, ''), '没有这个人'].map(of => ({ of, said: scheduleSaid(allMeetings, of) })),
    curriculum: [['计算机科学与技术'], ['软件工程', '2024'], ['计算机'], ['不存在的专业']].map(([major, grade]) => ({ major, grade: grade ?? null, said: curriculumSaid(planCourses, major!, grade) })),
};
// What a glance outside the app shows at a few moments: the day, the week, what is due, exams ahead, when it changes next.
const glance = {
    moments: [{ date: '2026-11-09', min: 16 * 60 }, { date: '2026-11-09', min: 7 * 60 }, { date: '2026-11-14', min: 20 * 60 }, { date: '2026-11-13', min: 23 * 60 }, { date: '2027-01-14', min: 22 * 60 }, { date: addDays(examined.date, -5), min: 9 * 60 }, { date: examined.date, min: 7 * 60 }].map(now => ({
        now, day: (day => ({ date: day.date, events: day.events.map(event => event.id) }))(glanceDay(taskLine, now)),
        week: glanceWeek(taskLine, now).map(day => ({ date: day.date, events: day.events.map(event => event.id) })),
        due: glanceDue(taskLine, now).map(task => task.id),
        exams: glanceExams(taskLine, now).map(day => ({ date: day.date, days: day.days, events: day.events.map(event => event.id) })),
        next: glanceNextChange(taskLine, now),
    })),
    term: glanceTerm(taskLine),
};
// Where the sun is over the campus, which lights the scene and casts the buildings' shadows on every map.
// Where the campus is, from its own footprints; the sun is reckoned for its middle.
const campus = campusFrame(read<{ buildings: { geometry: import('geojson').Geometry }[]; context: { geometry: import('geojson').Geometry }[] }>(`${base}/space/仙林/model.json`));
const sun = [['2026-11-14', 480], ['2026-11-14', 720], ['2026-11-14', 1020], ['2026-06-21', 360], ['2026-06-21', 780], ['2026-12-22', 750], ['2028-03-01', 600], ['2026-03-20', 1140]]
    .map(([date, min]) => ({ date, min, ...sunAt(date as string, min as number, campus) }));
writeFileSync('scripts/parity/golden.json', JSON.stringify({ campusTimes, practice, examHistory: examHistoryCases, frame: campus, sun, glance, materials: { cases: materialCases, counts: materialCounts }, answers, entities, finding, routing, steps: stepCases, memory: memoryCases, settingsSync, thread, chats, assistant: assistantCases, semantics, courses, tasks, labs, places, labels, from, recommend, hoursCases, runDays: line.run!.days, lastLesson: lastDay, around, tones, sharing, term, periods, calendar, run, schedules, days, moments, rooms: { days: roomDays, cases: rooms }, edgeCases: { lastClasses, colours, names, compactPlaces, attendanceExams, examAttendance, examReminders } }, null, 1) + '\n');
console.log(JSON.stringify({ schedules: schedules.length, days: days.length, moments: moments.length, rooms: rooms.length }));
