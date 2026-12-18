// One's own task, opened from the list or the timeline. Its title is edited where it stands; when it is planned,
// when it is due, how important it is and which course it is for sit in one row, each opening its own few choices
// in place; then its steps and a note. Everything is kept as it is changed.
import { Button, Input, OptionList, Select, Textarea, TextFilter, TextPicker, ToggleGroup } from '@hicancan/linen-ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { courseIdentity } from '@/world/courses';
import { arrange } from '@/world/layers';
import { eventsOn, nextLesson, type Timeline } from '@/world/events';
import { courseName, courseShort } from '@/world/names';
import { DAY_REMINDERS, deleteTask, newTaskId, saveTask, TASK_NOT_SAVED, TIMED_REMINDERS, toggleDone, type Task } from '@/world/tasks';
import { addDays, dayWord, hm, minutesOf, momentNow, weekdayOf } from '@/world/time';
import { availableSlots, type TimeSlot } from '@/world/planning';
import { Sheet } from '@/ui/Sheet';
import { TaskCheck } from './views/TaskRow';
import { EventChoices } from './EventChoices';

const PRIORITIES = [
    { key: '0', label: '无优先级', value: undefined }, { key: '1', label: '低优先级', value: 1 },
    { key: '2', label: '中优先级', value: 2 }, { key: '3', label: '高优先级', value: 3 },
] as const;
const DURATIONS = [15, 30, 60, 90, 120];
type Panel = 'plan' | 'due' | 'course' | null;

/** On a weekend “next Monday” can already be represented by tomorrow or the day after. */
function quickDays(today: string) {
    const weekday = weekdayOf(today);
    const friday = addDays(today, (5 - weekday + 7) % 7), monday = addDays(today, 8 - weekday);
    const after = addDays(today, 2);
    return [{ key: today, label: '今天' }, { key: addDays(today, 1), label: '明天' }, { key: after, label: '后天' },
        ...(friday > after ? [{ key: friday, label: '周五' }] : []), ...(monday > after ? [{ key: monday, label: '下周一' }] : [])];
}

function Reminders({ timed, selected = [], onChange }: { timed: boolean; selected?: number[]; onChange: (minutes: number[]) => void }) {
    const choices = timed ? TIMED_REMINDERS : DAY_REMINDERS;
    return <>
        <span className="tlabel">提醒</span>
        <ToggleGroup label="提醒" className={timed ? 'timed' : undefined} items={choices.map(({ minutes, name }) => ({ key: String(minutes), label: name }))}
            selected={selected.map(String)} onToggle={key => {
                const minutes = Number(key);
                onChange(selected.includes(minutes) ? selected.filter(value => value !== minutes) : [...selected, minutes].sort((a, b) => a - b));
            }} />
    </>;
}

export function TaskSheet({ task, line, top, onClose }: { task: Task; line: Timeline; top?: ReactNode; onClose: () => void }) {
    const now = momentNow();
    const day = task.date && task.start !== undefined ? eventsOn(line, task.date) : [];
    const planned = day.find(item => item.task?.id === task.id);
    const [title, setTitle] = useState(task.title);
    const [note, setNote] = useState(task.note ?? '');
    const [step, setStep] = useState('');
    const [panel, setPanel] = useState<Panel>(null);
    const [slots, setSlots] = useState<TimeSlot[] | null>(null);
    useEffect(() => setTitle(task.title), [task.title]);
    useEffect(() => setSlots(null), [task, line.preferences]);
    const [failed, setFailed] = useState(false);
    const report = (saved: boolean) => { setFailed(!saved); return saved; };
    const save = (change: Partial<Task>) => report(saveTask({ ...task, ...change }));
    const steps = line.tasks.filter(item => item.parent === task.id);
    const courses = [...new Map(line.meetings.map(meeting => [courseIdentity(meeting), line.names?.[courseIdentity(meeting)] ?? courseName(meeting.course.name)])).entries()];
    const duration = task.start !== undefined && task.end !== undefined ? task.end - task.start : 30;
    const planOn = (date: string) => save({ date, start: task.start ?? 9 * 60, end: task.end ?? (task.start ?? 9 * 60) + duration });
    const suggest = (minutes: number) => setSlots(availableSlots(line, { from: now.date, to: addDays(now.date, 6), minutes, exclude: task.id, due: task.due }, now, 6));
    const courseTrigger = useRef<HTMLButtonElement>(null);
    const days = quickDays(now.date);
    const open = (next: Panel) => setPanel(panel === next ? null : next);
    const plan = task.date ? `${dayWord(task.date, now.date)} ${hm(task.start!)}${task.end !== undefined ? `–${hm(task.end)}` : ''}` : '安排时间';
    const due = task.due ? `${dayWord(task.due.date, now.date)}${task.due.time !== undefined ? ` ${hm(task.due.time)}` : ''} 截止` : '截止';
    const late = Boolean(task.due && (task.due.date < now.date || (task.due.date === now.date && (task.due.time ?? 1440) <= now.min)) && !task.done);
    const course = task.course ? courses.find(([id]) => id === task.course)?.[1] : undefined;
    // A task for a course is most often due at its next class: one tap sets the deadline to when that class begins.
    const nextClass = task.course ? nextLesson(line, task.course, now, courseIdentity) : null;
    const dueAtClass = nextClass && task.due?.date === nextClass.date && task.due.time === nextClass.start;
    return (
        <Sheet top={top} className={`toned task p${task.priority ?? 0}`} onClose={onClose} title={<span className="ttitle">
            <TaskCheck task={task} setFailed={setFailed} />
            <Textarea rows={2} className={task.done ? 'task-done' : ''} value={title} aria-label="待办" onChange={event => setTitle(event.target.value.replace(/[\r\n]+/g, ' '))}
                onBlur={() => title.trim() && title.trim() !== task.title ? save({ title: title.trim() }) : setTitle(task.title)}
                onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur(); } }} />
        </span>}>
            {failed && <p role="alert">{TASK_NOT_SAVED}</p>}
            <div className="tchips">
                <Button variant="text" className={task.date ? 'set' : ''} aria-expanded={panel === 'plan'} onClick={() => open('plan')}>{plan}</Button>
                <Button variant="text" className={late ? 'late' : task.due ? 'set' : ''} aria-expanded={panel === 'due'} onClick={() => open('due')}>{due}</Button>
                <TextPicker label="优先级" className={`p${task.priority ?? 0}`} selected={String(task.priority ?? 0)} items={PRIORITIES}
                    onSelect={key => save({ priority: PRIORITIES.find(item => item.key === key)?.value })} />
                {courses.length > 0 && <Button variant="text" className={course ? 'set' : ''} aria-expanded={panel === 'course'}
                    onClick={e => { courseTrigger.current = e.currentTarget; open('course'); }}>{course ? courseShort(course) : '课程'}</Button>}
            </div>
            {panel === 'plan' && <div className="tpanel">
                <TextFilter label="快速选择安排日期" items={days} selected={task.date ?? ''} onSelect={planOn} />
                <Input type="date" aria-label="日期" value={task.date ?? ''} onChange={event => event.target.value && planOn(event.target.value)} />
                {task.date && <>
                    <div className="trow">
                        <label><span>开始</span><Input type="time" value={hm(task.start!)} onChange={event => { if (!event.target.value) return; const start = minutesOf(event.target.value); save({ start, end: Math.min(1440, start + duration) }); }} /></label>
                        <label><span>用时</span><Select value={duration} onChange={event => save({ end: Math.min(1440, task.start! + Number(event.target.value)) })}>{[...new Set([...DURATIONS, duration])].sort((a, b) => a - b).map(minutes => <option key={minutes} value={minutes}>{minutes < 60 ? `${minutes} 分钟` : `${minutes / 60} 小时`}</option>)}</Select></label>
                    </div>
                    <Reminders timed selected={task.remind} onChange={remind => save({ remind })} />
                </>}
                <div className="trow">
                    <Button variant="text" onClick={() => suggest(duration)}>找一段空闲</Button>
                    {task.date && <Button variant="text" onClick={() => save({ date: undefined, start: undefined, end: undefined, remind: undefined })}>不安排时间</Button>}
                </div>
                {slots && <div>{slots.length ? slots.map(slot => <button className="kv" key={`${slot.date}:${slot.start}`} onClick={() => { save({ date: slot.date, start: slot.start, end: slot.end }); setSlots(null); }}>
                    <span className="v">{dayWord(slot.date, now.date)} {hm(slot.start)}–{hm(slot.end)}<small>{slot.penalty ? `与 ${slot.clashes.length} 项“尽量避开”的安排重叠` : '这段时间没有别的安排'}</small></span></button>)
                    : <p className="meta">截止前的七天里没有合适的空闲，可以缩短用时。</p>}</div>}
            </div>}
            {panel === 'due' && <div className="tpanel">
                <TextFilter label="快速选择截止日期" items={nextClass ? [{ key: 'next', label: '下节课前', title: `${dayWord(nextClass.date, now.date)} ${hm(nextClass.start)} 上课` }, ...days] : days}
                    selected={dueAtClass ? 'next' : task.due?.date ?? ''}
                    onSelect={key => save({ due: nextClass && key === 'next' ? { date: nextClass.date, time: nextClass.start } : { ...task.due, date: key } })} />
                <Input type="date" aria-label="截止日期" value={task.due?.date ?? ''} onChange={event => event.target.value && save({ due: { ...task.due, date: event.target.value } })} />
                {task.due && <>
                    <label className="tline"><span>时间</span><Input type="time" value={task.due.time !== undefined ? hm(task.due.time) : ''} onChange={event => save({ due: { ...task.due!, time: event.target.value ? minutesOf(event.target.value) : undefined, remind: undefined } })} /><small>留空就是当天结束前</small></label>
                    <Reminders timed={task.due.time !== undefined} selected={task.due.remind} onChange={remind => save({ due: { ...task.due!, remind } })} />
                    <Button variant="text" onClick={() => save({ due: undefined })}>不设截止</Button>
                </>}
            </div>}
            {panel === 'course' && <div className="tpanel">
                <OptionList label="课程" searchLabel="搜索课程" empty="没有匹配的课程" selected={task.course ?? ''}
                    options={[{ key: '', label: '不属于哪门课' }, ...courses.map(([key, label]) => ({ key, label, keywords: courseShort(label) }))]}
                    onSelect={key => {
                        if (!save({ course: key || undefined })) return;
                        setPanel(null);
                        courseTrigger.current?.focus();
                    }} />
            </div>}
            <div className="tsteps">
                {steps.map(item => <div key={item.id} className="tstep">
                    <TaskCheck task={item} setFailed={setFailed} />
                    <span className={item.done ? 'task-done' : ''}>{item.title}</span>
                    <button className="tskip" aria-label="删除步骤" onClick={() => report(deleteTask(item.id))}>×</button>
                </div>)}
                <Input className="tadd-step" aria-label="添加步骤" value={step} placeholder="+ 添加步骤" onChange={event => setStep(event.target.value)}
                    onKeyDown={event => { if (event.key === 'Enter' && step.trim()) { if (report(saveTask({ id: newTaskId(), title: step.trim(), parent: task.id }))) setStep(''); } }} />
            </div>
            <Textarea rows={3} value={note} placeholder="备注" onChange={event => setNote(event.target.value)} onBlur={() => note.trim() !== (task.note ?? '') && save({ note: note.trim() || undefined })} />
            {planned && <EventChoices line={line} event={planned} overlaps={arrange(day, undefined, planned).overlaps} />}
            <div className="btns">
                <button className="btn danger-text" onClick={() => { if (report(deleteTask(task.id))) onClose(); }}>删除</button>
                <button className="btn go" onClick={() => { if (report(toggleDone(task)) && !task.done) onClose(); }}>{task.done ? '标为未完成' : '完成'}</button>
            </div>
        </Sheet>
    );
}
