import { schedule as words } from '../../../design/strings.json';
import { scopedRun } from '@/world/mornings';
import { finish } from './personal/model';
import type { Personal } from './personal/usePersonal';
import { useMemo, useEffect } from 'react';
import { selected, remember } from './personal/selected';
import type { Exam, Lab, TeachingClass, TeachingMeeting, TeachingPeriod, TeachingTerm } from '@/world/facts';
import type { Task } from '@/world/tasks';
import { attendingLabs, personalLabs } from '@/world/labs';
import { customMeetings } from '@/world/courses';
import { attendingExams, skippedExams } from '@/world/examAttendance';
import { examAttendanceScope, timetableEdits, type Preferences, type TimetableEdits } from '@/world/preferences';
import { loadCalendar, loadClasses, loadClassExams, loadClassLabs, loadClassMeetings, loadExams, loadLabs, loadMeetings, loadRuns, type MorningRun, type CalendarTerm } from '@/world/data';
import { gradeOf, holidayMap, type Timeline } from '@/world/events';
import { SEMESTER } from '@/world/config';
import { useSource } from '@/app/useSource';
import { courseName } from '@/world/names';

export type Who = { type: 'me' } | { type: 'class' | 'teacher' | 'course' | 'room'; id: string };
export const parseWho = (value: string | null): Who => {
    const cut = value?.indexOf(':') ?? -1;
    const type = cut > 0 ? value!.slice(0, cut) : '';
    return type === 'class' || type === 'teacher' || type === 'course' || type === 'room' ? { type, id: value!.slice(cut + 1) } : { type: 'me' };
};

interface Base { calendar: CalendarTerm[]; term: TeachingTerm; periods: TeachingPeriod[]; classes: TeachingClass[]; holidays: Map<string, string>; run: MorningRun | null }
export interface Loaded extends Base {
    unavailable: string[]; loading: boolean; retry: () => void; sessions: Lab[];
    line: Timeline; reference: Exam[]; uncut: TeachingMeeting[]; basis: TeachingMeeting[]; added: TeachingMeeting[]; classInfo: TeachingClass | null }

const distinct = (meetings: TeachingMeeting[]) => [...new Map(meetings.map(meeting => [meeting.id, meeting])).values()];

/** Everything needed to draw one person, class, course or room along time. */
export function useTimeline(who: Who, prefs: Preferences, ready: boolean, preview: string | null, tasks: Task[], personal?: Personal) {
    const me = who.type === 'me';
    const mine = me ? personal : undefined;
    const classId = me ? prefs.class : who.type === 'class' ? who.id : undefined;
    const other = !me && who.type !== 'class';
    const plan = mine?.plan;
    const { term, periods } = SEMESTER;
    const edits = useMemo<TimetableEdits>(() => me ? timetableEdits(prefs, term.term) : { hidden: [], added: [] }, [prefs, term, me]);

    const classes = useSource(classId ? loadClasses : undefined);
    const calendar = useSource(loadCalendar);
    const runs = useSource(me ? loadRuns : undefined);
    const teaching = useSource(classId && !plan?.courses ? loadClassMeetings : undefined, classId);
    const exams = useSource(classId ? loadClassExams : who.type === 'course' ? loadExams : undefined, classId);
    const labs = useSource(classId ? loadClassLabs : undefined, classId);
    const catalog = useSource(other || edits.added.length || preview ? loadMeetings : undefined);
    const allLabs = useSource(other || me && prefs.labs?.classes?.length ? loadLabs : undefined);
    const meetings = catalog.state === 'available' ? catalog.value : undefined;
    const account = mine?.account ?? '';
    const picks = useMemo(() => selected(term.term, account, edits.added, meetings), [term, account, edits.added, meetings]);
    useEffect(() => {
        if (!me || !ready || !mine?.ready || catalog.state === 'loading') return;
        try { remember(term.term, account, picks.rows); } catch { /* A full device can still display its live catalogue. */ }
    }, [term, account, picks, me, ready, mine?.ready, catalog.state]);
    const previewRows = useMemo(() => preview && meetings ? meetings.filter(row => row.teaching_class.id === preview) : [], [meetings, preview]);
    const base = useMemo<Base>(() => {
        const days = calendar.state === 'available' ? calendar.value : [];
        return { term, periods, calendar: days, holidays: holidayMap(days),
            classes: classes.state === 'available' ? classes.value : [],
            run: runs.state === 'available' ? runs.value[term.term] ?? null : null };
    }, [term, periods, calendar, classes, runs]);

    return useMemo(() => {
        const sources = { 课表: other ? catalog : teaching, 考试: exams, 实验: other ? allLabs : labs };
        const unavailable = Object.entries(sources).filter(([, source]) => source.state === 'unavailable').map(([name]) => name);
        const loading = Object.values(sources).some(source => source.state === 'loading');
        const retry = () => {
            for (const source of [teaching, classes, exams, labs, allLabs, catalog, runs, calendar]) {
                if (source.state === 'unavailable') source.retry();
            }
        };
        const selection = catalog.state === 'loading' ? '' : picks.missing ? words.missingCourse : picks.saved ? words.savedCourse : '';
        const error = [unavailable.length ? unavailable.join('、') + words.unread : '', selection].filter(Boolean).join('。') || null;
        if (me && (!ready || mine && !mine.ready)) return { loaded: null, term, error, previewRows };

        const catalogRows = meetings ?? [];
        const catalogLabs = allLabs.state === 'available' ? allLabs.value : [];
        const availableExams = exams.state === 'available' ? exams.value : [];
        const reference = who.type === 'course' ? availableExams.filter(e => courseName(e.course.name) === who.id) : availableExams;
        const schedule = teaching.state === 'available' ? teaching.value
            : who.type === 'teacher' ? catalogRows.filter(m => m.teachers.some(t => t.name === who.id))
            : who.type === 'course' ? catalogRows.filter(m => courseName(m.course.name) === who.id)
            : who.type === 'room' ? catalogRows.filter(m => m.room === who.id) : [];
        const sessions = labs.state === 'available' ? labs.value
            : who.type === 'teacher' ? catalogLabs.filter(l => l.teachers.includes(who.id))
            : who.type === 'course' ? catalogLabs.filter(l => courseName(l.course.name) === who.id)
            : who.type === 'room' ? catalogLabs.filter(l => l.room === who.id) : [];
        const rows = mine?.rows;
        const hidden = new Set(edits.hidden);
        const baseRows = plan?.courses && rows ? rows.meetings : schedule;
        const own = baseRows.filter(meeting => !hidden.has(meeting.teaching_class.id));
        const added = picks.rows.filter(meeting => !hidden.has(meeting.teaching_class.id) && !own.some(row => row.id === meeting.id));
        // One's own courses join as meetings, and every lesson carries the name its person gave its course.
        const plain = distinct([...own, ...added, ...(edits.custom ?? []).flatMap(customMeetings)]);
        const finished = finish(base.term, plain, plan?.last);
        const classInfo = classId ? base.classes.find(item => item.id === classId || item.name === classId) ?? null : null;
        const retained = plan?.exams && rows ? reference.filter(e => !rows.covered.includes(e.id) && !rows.matched.includes(e.id)) : reference;
        const candidates = plan?.exams && rows ? [...rows.exams, ...(plan.exams.rows.length ? [] : retained)] : reference;
        const choices = {
            ...(classId ? prefs.examAttendance?.[examAttendanceScope(base.term.term, classId)] : undefined),
            ...Object.fromEntries((plan?.exams?.skip ?? []).map(id => [id, false])),
        };
        const selected = who.type === 'me' ? attendingExams(candidates, choices) : reference;
        const grade = gradeOf(classInfo?.grade, base.term);
        const planRun = base.run && scopedRun(prefs.run, base.term.term, base.run);
        const runOn = who.type === 'me' && planRun && (planRun.on ?? (grade === 1 || grade === 2));
        const ownLabs = me ? personalLabs(sessions, prefs.labs?.classes ?? [], catalogLabs) : sessions;
        const attending = me ? attendingLabs(ownLabs, prefs.labs) : sessions;
        const line: Timeline = { term: base.term, periods, meetings: finished, labs: attending, exams: selected, holidays: base.holidays, run: runOn && base.run ? { rule: base.run, days: planRun!.days, adjust: planRun!.adjust } : null, tasks: who.type === 'me' ? tasks : [], names: edits.names };
        line.preferences = who.type === 'me' ? prefs.events : undefined;
        line.skippedExams = who.type === 'me' ? skippedExams(candidates, choices) : [];
        line.courseMeetings = distinct([...baseRows, ...plain]);
        const loaded: Loaded = { ...base, line, basis: baseRows, added, classInfo, reference, uncut: plain, unavailable, loading, retry, sessions: ownLabs };
        return { loaded, term, error, previewRows };
    }, [ready, me, mine?.ready, mine?.rows, plan, base, term, periods, edits, tasks, prefs, previewRows, classId, who, other,
        teaching, exams, labs, allLabs, catalog, meetings, classes, runs, calendar, picks]);
}
