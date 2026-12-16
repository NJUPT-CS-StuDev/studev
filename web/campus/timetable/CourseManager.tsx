import { Choice } from '@hicancan/linen-ui';
import { useMemo, useState } from 'react';
import { useTimeline, type Loaded } from './useTimeline';
import { usePreferences } from '@/app/usePreferences';
import { useTasks } from '@/app/useTasks';
import { LabSettings } from './LabSettings';
import { AddCourse } from './AddCourse';
import type { Personal } from './personal/usePersonal';
import { schedule as words } from '../../../design/strings.json';
import { timetableEdits, updateTimetableEdits, type Preferences } from '@/world/preferences';
import { courseName, roomLabel } from '@/world/names';
import { dateLabel, WEEKDAYS } from '@/world/time';
import { weeksText } from '@/world/exams';
import { Chevron } from '@/ui/Icons';
import { Sheet } from '@/ui/Sheet';
import { TextAction } from '@/ui/Controls';
import { courseIdentity, sameCourse, managedCourses, type CustomCourse } from '@/world/courses';
import { CourseResources } from './EventSheet';
import { CustomCourses } from './CustomCourses';

interface Props {
    personal: Personal;
    onBack: () => void;
    onClose: () => void;
}

const me = { type: 'me' } as const;
export function CourseManager(props: Props) {
    const { prefs } = usePreferences(true);
    const tasks = useTasks();
    const { loaded } = useTimeline(me, prefs, true, null, tasks, props.personal);
    if (!loaded || props.personal.fault) return <Sheet menu="lessons" title="课程" onBack={props.onBack} onClose={props.onClose}>
        <p role="status">{props.personal.fault || '正在读取课程…'}</p></Sheet>;
    return <Courses {...props} schedule={loaded} prefs={prefs} />;
}

function Courses({ schedule, personal, prefs, onBack, onClose }: Props & { schedule: Loaded; prefs: Preferences }) {
    const { term, periods, sessions: labs, basis, added } = schedule;
    const sources = { class: personal.plan.courses ? '个人课表' : '班级课表', added: '从全校课程添加', custom: '自行添加' };
    const edits = timetableEdits(prefs, term.term);
    const [view, show] = useState<'labs' | 'add' | 'last'>();
    const [query, search] = useState('');
    const [error, setError] = useState('');
    const ends = Object.entries(personal.plan.last ?? {});
    const [selected, setSelected] = useState<string | null>(null);
    const [hidden, setHidden] = useState(false);
    const [editing, setEditing] = useState<CustomCourse | null>(null);
    const [naming, setNaming] = useState<string | null>(null);
    const courses = useMemo(() => managedCourses(basis, added, edits), [basis, added, edits]);
    const picked = courses.find(course => course.id === selected);
    const titleOf = (course: typeof courses[number]) => course.custom?.name ?? edits.names?.[courseIdentity(course.meetings[0]!)] ?? courseName(course.meetings[0]!.course.name);
    const leaveDetail = () => { setSelected(null); setNaming(null); };
    const list = () => show(undefined);
    if (view === 'add') return <AddCourse semester={term.term} onBack={list} onClose={onClose} onAdded={() => { search(''); setHidden(false); list(); }} />;
    if (view === 'labs') return <LabSettings loaded={schedule} prefs={prefs} onBack={list} onClose={onClose} />;
    if (view === 'last') return <Sheet menu="last" title="提前结课" onBack={list} onClose={onClose}>
        <p className="fine lead">{words.last}</p>
        {error && <p className="danger" role="alert">{error}</p>}
        {ends.map(([id, end]) => <button key={id} className="kv" onClick={() => {
            const last = { ...personal.plan.last };
            delete last[id];
            try { personal.save({ ...personal.plan, last }); setError(''); }
            catch (e) { setError(e instanceof Error ? e.message : '撤销失败，请重试。'); }
        }}><span className="v">{end.name}<small>最后一节 · {dateLabel(end.date)} 第 {end.period} 节</small></span><span className="text-action">撤销结课</span></button>)}
    </Sheet>;
    if (editing) return <CustomCourses key={editing.id} term={term.term} weeks={term.weeks.length}
        periods={periods.length} initial={editing} onClose={() => setEditing(null)} onBack={() => setEditing(null)} />;
    if (picked) {
        const first = picked.meetings[0]!;
        const linkedLabs = labs.filter(lab => sameCourse(lab, first));
        const changeName = (name: string | null) => {
            updateTimetableEdits(term.term, current => {
                const names = { ...current.names }, id = courseIdentity(first);
                if (name?.trim()) names[id] = name.trim(); else delete names[id];
                return { ...current, names: Object.keys(names).length ? names : undefined };
            }); setNaming(null);
        };
        const remove = () => {
            updateTimetableEdits(term.term, current => picked.source === 'custom'
                ? { ...current, custom: (current.custom ?? []).filter(course => `custom:${course.id}` !== picked.id) }
                : picked.source === 'added' ? { ...current, added: current.added.filter(id => id !== picked.id) }
                    : { ...current, hidden: [...new Set([...current.hidden, picked.id])] });
            leaveDetail();
        };
        return <Sheet menu="lesson" title={titleOf(picked)} onBack={leaveDetail} onClose={onClose}>
            <p className="meta">{sources[picked.source]}{picked.hidden ? ' · 已隐藏' : ''}</p>
            <h3 className="sh">上课安排</h3>
            {picked.meetings.map(meeting => {
                const start = periods.find(period => period.period === meeting.periods[0])?.start;
                const end = periods.find(period => period.period === meeting.periods[1])?.end;
                return <div className="kv" key={meeting.id}><span className="v">{WEEKDAYS[meeting.weekday]} · 第 {meeting.periods[0]}{meeting.periods[0] === meeting.periods[1] ? '' : `–${meeting.periods[1]}`} 节{start && end ? ` · ${start}–${end}` : ''}<small>{weeksText(meeting.weeks)} · {meeting.room ? roomLabel(meeting.room) : meeting.location || '地点未定'}</small><small>{meeting.teachers.map(teacher => teacher.name).join('、') || '教师未定'}</small></span></div>;
            })}
            <CourseResources code={first.course.code} course={courseName(first.course.name)} />
            {linkedLabs.length > 0 && <><h3 className="sh">关联实验 · {linkedLabs.length} 次</h3>{linkedLabs.map(lab => <div className="kv" key={lab.id}><span className="v">{lab.project}<small>{dateLabel(lab.date)} {lab.start}–{lab.end} · {lab.room ? roomLabel(lab.room) : lab.place}</small></span></div>)}<button className="kv" data-action="labs" onClick={() => show('labs')}><span className="v">管理实验安排</span><Chevron /></button></>}
            {picked.custom ? <button className="btn wide" onClick={() => setEditing(picked.custom!)}>编辑课程</button> : naming === null
                ? <button className="kv" onClick={() => setNaming(titleOf(picked))}><span className="v">编辑名称</span><Chevron /></button>
                : <><div className="kv rename"><input className="tf" aria-label="课程显示名称" maxLength={60} value={naming} onChange={event => setNaming(event.target.value)} /><TextAction disabled={!naming.trim() || naming.trim() === titleOf(picked)} onClick={() => changeName(naming)}>保存名称</TextAction></div><TextAction muted onClick={() => setNaming(null)}>取消</TextAction>{edits.names?.[courseIdentity(first)] && <TextAction muted onClick={() => changeName(null)}>恢复原名</TextAction>}</>}
            {picked.hidden ? <button className="btn wide" onClick={() => { updateTimetableEdits(term.term, current => ({ ...current, hidden: current.hidden.filter(id => id !== picked.id) })); leaveDetail(); }}>恢复到课表</button>
                : <button className="kv" onClick={remove}><span className="v danger">{picked.source === 'class' ? '从我的课表隐藏' : '移除这门课'}</span></button>}
        </Sheet>;
    }
    const needle = query.trim().toLowerCase();
    const shown = courses.filter(course => course.hidden === hidden && (!needle || titleOf(course).toLowerCase().includes(needle) ||
        course.meetings.some(m => [m.course.name, m.course.code, ...m.teachers.map(t => t.name)].some(value => value?.toLowerCase().includes(needle)))));
    return <Sheet menu="lessons" className="managed-lessons" title="课程" onBack={onBack} onClose={onClose}>
        <div className="lesson-actions">
            <button className="text-action" data-action="add" onClick={() => show('add')}>{words.addLesson}</button>
            <button className="text-action" data-action="last" onClick={() => show('last')}>提前结课{ends.length > 0 && ' · ' + ends.length}</button>
        </div>
        <input className="tf" type="search" value={query} onChange={e => search(e.target.value)}
            placeholder="搜索课程、代码或教师" aria-label="搜索课程、代码或教师" />
        <Choice className="course-filter" label="课程显示状态" selected={hidden ? 'hidden' : 'visible'}
            items={[{ key: 'visible', label: '已显示' }, { key: 'hidden', label: '已隐藏' }]}
            onSelect={key => setHidden(key === 'hidden')} />
        {schedule.unavailable.includes('课表') && <p role="status">班级课表暂时无法加载 <TextAction refresh onClick={schedule.retry}>重试</TextAction></p>}
        {shown.map(course => {
            const teachers = [...new Set(course.meetings.flatMap(m => m.teachers.map(t => t.name)))].join('、');
            const days = [...new Set(course.meetings.map(m => WEEKDAYS[m.weekday]))].join('、');
            return <button className="kv" key={course.id} data-action={course.id} aria-label={'查看课程详情：' + titleOf(course)} onClick={() => setSelected(course.id)}>
                <span className="v">{titleOf(course)}<small>{teachers || sources[course.source]} · {days}</small></span><Chevron />
            </button>;
        })}
        {!schedule.loading && !shown.length && <p className="empty">{needle ? '没有找到这门课程' :
            hidden ? '没有隐藏的课程' : '还没有课程，可以选择班级或添加课程。'}</p>}
    </Sheet>;
}
