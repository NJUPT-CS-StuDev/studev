import { scopedRun } from '@/world/mornings';
import { finish } from './personal/model';
import type { Personal } from './personal/usePersonal';
import { useEffect, useMemo, useState } from 'react';
import type { Exam, Lab, TeachingClass, TeachingMeeting, TeachingPeriod, TeachingTerm } from '@/world/facts';
import type { Task } from '@/world/tasks';
import { attendingLabs, personalLabs } from '@/timetable/model/labs';
import { customMeetings } from '@/timetable/model/courses';
import { attendingExams, skippedExams } from '@/timetable/model/examAttendance';
import { examAttendanceScope, timetableEdits, type Preferences, type TimetableEdits } from '@/world/preferences';
import { loadCalendar, loadClasses, loadClassExams, loadClassLabs, loadClassMeetings, loadExams, loadLabs, loadMeetings, loadPeriods, loadRuns, loadTerm, type MorningRun } from '@/world/data';
import { gradeOf, holidayMap, type Timeline } from '@/world/events';
import { courseName } from '@/world/names';

export type Who = { type: 'me' } | { type: 'class' | 'teacher' | 'course' | 'room'; id: string };
export const parseWho = (value: string | null): Who => {
    const cut = value?.indexOf(':') ?? -1;
    const type = cut > 0 ? value!.slice(0, cut) : '';
    return type === 'class' || type === 'teacher' || type === 'course' || type === 'room' ? { type, id: value!.slice(cut + 1) } : { type: 'me' };
};

interface Base { term: TeachingTerm; periods: TeachingPeriod[]; classes: TeachingClass[]; holidays: Map<string, string>; run: MorningRun | null }
export interface Loaded extends Base { line: Timeline; reference: Exam[]; uncut: TeachingMeeting[]; own: TeachingMeeting[]; added: TeachingMeeting[]; classInfo: TeachingClass | null }

const distinct = (meetings: TeachingMeeting[]) => [...new Map(meetings.map(meeting => [meeting.id, meeting])).values()];

/** Everything needed to draw one person, class, course or room along time. */
export function useTimeline(who: Who, prefs: Preferences, ready: boolean, preview: string | null, tasks: Task[], personal?: Personal) {
    const [base, setBase] = useState<Base | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [source, setSource] = useState<{ key: string; meetings: TeachingMeeting[]; labs: Lab[]; exams: Exam[] } | null>(null);
    const [previewRows, setPreviewRows] = useState<TeachingMeeting[]>([]);

    useEffect(() => {
        Promise.all([loadTerm(), loadPeriods(), loadClasses(), loadCalendar(), loadRuns()]).then(([term, periods, classes, calendar, runs]) => {
            setBase({ term, periods, classes, holidays: holidayMap(calendar), run: runs[term.term] ?? null });
        }).catch(reason => setError(String(reason)));
    }, []);

    const classId = who.type === 'me' ? prefs.class ?? null : who.type === 'class' ? who.id : null;
    const key = `${who.type}:${who.type === 'me' ? prefs.class : who.id}`;
    // A shared URL already names the schedule. Only one's own class waits for preferences.
    const mine = who.type === 'me' ? personal : undefined;
    const plan = mine?.plan, rows = mine?.rows;
    const readyToRead = who.type !== 'me' || ready;
    useEffect(() => {
        if (!readyToRead) return;
        let live = true;
        const load = who.type === 'me' && !classId
            ? Promise.resolve({ meetings: [], labs: [], exams: [] })
            : classId
            ? Promise.all([loadClassMeetings(classId), loadClassLabs(classId), loadClassExams(classId)]).then(([meetings, labs, exams]) => ({ meetings, labs, exams }))
            : Promise.all([loadMeetings(), loadLabs(), who.type === 'course' ? loadExams() : Promise.resolve([] as Exam[])]).then(([all, labs, exams]) => ({
                exams: who.type === 'course' ? exams.filter(exam => courseName(exam.course.name) === who.id) : [],
                labs: who.type === 'teacher' ? labs.filter(lab => lab.teachers.includes(who.id))
                    : who.type === 'course' ? labs.filter(lab => courseName(lab.course.name) === who.id)
                        : who.type === 'room' ? labs.filter(lab => lab.room === who.id) : [],
                meetings: who.type === 'teacher' ? all.filter(meeting => meeting.teachers.some(teacher => teacher.name === who.id))
                    : who.type === 'course' ? all.filter(meeting => courseName(meeting.course.name) === who.id)
                        : who.type === 'room' ? all.filter(meeting => meeting.room === who.id) : [],
            }));
        load.then(value => { if (live) setSource({ key, ...value }); }).catch(reason => { if (live) setError(String(reason)); });
        return () => { live = false; };
    }, [classId, key, readyToRead, who]);

    const term = base?.term.term ?? '';
    const edits = useMemo(() => who.type === 'me' ? timetableEdits(prefs, term) : { hidden: [] as string[], added: [] as string[] } as TimetableEdits, [prefs, term, who.type]);
    const [catalogRows, setCatalogRows] = useState<TeachingMeeting[]>([]);
    const [catalogLabs, setCatalogLabs] = useState<Lab[]>([]);
    const needMeetings = edits.added.length > 0 || Boolean(preview);
    const needAll = needMeetings || Boolean(prefs.labs?.classes?.length);
    useEffect(() => {
        if (!needAll) return;
        let live = true;
        Promise.all([needMeetings ? loadMeetings() : Promise.resolve([] as TeachingMeeting[]), prefs.labs?.classes?.length ? loadLabs() : Promise.resolve([] as Lab[])]).then(([all, labs]) => {
            if (!live) return;
            const wanted = new Set(edits.added);
            setCatalogRows(all.filter(meeting => wanted.has(meeting.teaching_class.id)));
            setCatalogLabs(labs);
            setPreviewRows(preview ? all.filter(meeting => meeting.teaching_class.id === preview) : []);
        }).catch(() => undefined);
        return () => { live = false; };
    }, [edits.added, needAll, needMeetings, prefs.labs?.classes, preview]);

    return useMemo<{ loaded: Loaded | null; term: TeachingTerm | null; error: string | null; previewRows: TeachingMeeting[] }>(() => {
        if (!base || !source || source.key !== key || mine && !mine.ready) return { loaded: null, term: base?.term ?? null, error, previewRows };
        const hidden = new Set(edits.hidden);
        const baseRows = plan?.courses && rows ? rows.meetings : source.meetings;
        const own = baseRows.filter(meeting => !hidden.has(meeting.teaching_class.id));
        const added = catalogRows.filter(meeting => edits.added.includes(meeting.teaching_class.id) && !hidden.has(meeting.teaching_class.id) && !own.some(row => row.id === meeting.id));
        // One's own courses join as meetings, and every lesson carries the name its person gave its course.
        const plain = distinct([...own, ...added, ...(edits.custom ?? []).flatMap(customMeetings)]);
        const meetings = finish(base.term, plain, plan?.last);
        const classInfo = classId ? base.classes.find(item => item.id === classId || item.name === classId) ?? null : null;
        const candidates = plan?.exams && rows ? rows.exams : source.exams;
        const choices = plan?.exams ? Object.fromEntries((plan.exams.skip ?? []).map(id => [id, false]))
            : classId ? prefs.examAttendance?.[examAttendanceScope(base.term.term, classId)] ?? {} : {};
        const exams = who.type === 'me' ? attendingExams(candidates, choices) : source.exams;
        const grade = gradeOf(classInfo?.grade, base.term);
        const planRun = base.run && scopedRun(prefs.run, base.term.term, base.run);
        const runOn = who.type === 'me' && planRun && (planRun.on ?? (grade === 1 || grade === 2));
        const labs = who.type === 'me' ? attendingLabs(personalLabs(source.labs, prefs.labs?.classes ?? [], catalogLabs), prefs.labs) : source.labs;
        const line: Timeline = { term: base.term, periods: base.periods, meetings, labs, exams, holidays: base.holidays, run: runOn && base.run ? { rule: base.run, days: planRun!.days, adjust: planRun!.adjust } : null, tasks: who.type === 'me' ? tasks : [], names: edits.names };
        line.preferences = who.type === 'me' ? prefs.events : undefined;
        line.skippedExams = who.type === 'me' ? skippedExams(candidates, choices) : [];
        line.courseMeetings = distinct([...baseRows, ...plain]);
        return { loaded: { ...base, line, own, added, classInfo, reference: source.exams, uncut: plain }, term: base.term, error, previewRows };
    }, [plan, rows, mine?.ready, base, catalogLabs, catalogRows, classId, prefs.labs, prefs.events, tasks, edits, error, key, prefs.examAttendance, prefs.run, previewRows, source, who.type]);
}
