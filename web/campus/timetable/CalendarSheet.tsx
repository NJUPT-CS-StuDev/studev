// The timetable as a calendar file, written here from this person's own timetable. Keeping a
// calendar up to date afterwards is what the Android app does.
import { useMemo, useState } from 'react';
import { writePreferences, type Preferences } from '@/world/preferences';
import type { CalendarTerm } from '@/world/data';
import type { Timeline } from '@/world/events';
import { Sheet } from '@/ui/Sheet';
import { Toggle } from '@/ui/Controls';
import { CALENDARS, DEFAULT_EXAM_REMINDERS, EXAM_REMINDERS, calendarFile, daysOffEntries, downloadCalendar, examEntries, labEntries, lessonEntries, runEntries, taskEntries, type CalendarKind, type ExamReminder } from './model/calendar';

export function CalendarSheet({ line, className, calendar, unavailable, loading, prefs, onClose }: { line: Timeline; calendar: CalendarTerm[]; unavailable: string[]; loading: boolean; className: string; prefs: Preferences; onClose: () => void }) {
    const kinds = CALENDARS.filter(({ kind }) => kind !== 'run' || line.run);
    const [picked, setPicked] = useState<CalendarKind[]>(kinds.map(({ kind }) => kind));
    const reminders = useMemo(() => (prefs.examReminders ?? DEFAULT_EXAM_REMINDERS).filter((key): key is ExamReminder => EXAM_REMINDERS.some(item => item.key === key)), [prefs.examReminders]);
    const toggleReminder = (key: ExamReminder) => writePreferences(current => ({ ...current, examReminders: EXAM_REMINDERS.map(item => item.key).filter(item => (item === key) !== reminders.includes(item)) }));
    const entries = useMemo(() => [
        ...(picked.includes('lessons') ? [...lessonEntries(line), ...labEntries(line), ...daysOffEntries(calendar.filter(term => term.number === line.term.number))] : []),
        ...(picked.includes('exams') ? examEntries(line.exams, reminders, line) : []),
        ...(picked.includes('tasks') ? taskEntries(line) : []),
        ...(picked.includes('run') && line.run ? runEntries(line.run) : []),
    ], [picked, line, calendar, reminders]);
    const download = () => {
        downloadCalendar(`StuDev ${className}.ics`, calendarFile(`StuDev ${className}`, entries, new Date()));
    };
    return (
        <Sheet title="导出到日历" onClose={onClose}>
            <p className="fine lead">按当前日程导出。已移除的课程和不参加的考试不会写入日历。安排有变动时，请重新下载。</p>
            {unavailable.length > 0 && <p role="status">{unavailable.join('、')}暂时无法读取，只导出本机已有的安排。</p>}
            {loading && <p role="status">还有公开安排正在加载。现在下载只包含已显示的安排。</p>}
            {kinds.map(({ kind, name }) => (
                <button className="kv" key={kind} onClick={() => setPicked(current => current.includes(kind) ? current.filter(item => item !== kind) : [...current, kind])}>
                    <span className="v">{name}</span><Toggle on={picked.includes(kind)} />
                </button>
            ))}
            {picked.includes('exams') && <>
                <h3 className="sh gap">考试提醒</h3>
                <div className="picks">
                    {EXAM_REMINDERS.map(({ key, name }) => <button key={key} className={reminders.includes(key) ? 'on' : ''} onClick={() => toggleReminder(key)}>{name}</button>)}
                </div>
            </>}
            {picked.length > 0 && !entries.length && !loading && <p className="fine">所选日程暂无可导出的安排。</p>}
            <button className="btn go wide" disabled={!entries.length} onClick={download}>下载</button>
        </Sheet>
    );
}
