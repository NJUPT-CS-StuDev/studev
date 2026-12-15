import { usePersonal } from '@/timetable/personal/usePersonal';
import { SEMESTER } from '@/world/config';
import { useMemo, useState } from 'react';
import { formLink } from '@/world/product';
import { scopedRun } from '@/world/mornings';
import { writePreferences, updateRun, type Preferences } from '@/world/preferences';
import { ClassPicker } from '@/timetable/ClassPicker';
import { CourseManager } from '@/timetable/CourseManager';
import { CalendarSheet } from '@/timetable/CalendarSheet';
import { useTimeline } from '@/timetable/useTimeline';
import { useTasks } from '@/app/useTasks';
import { labCourseKey, labSheet } from '@/world/labs';
import { publishedOn } from '@/world/exams';
import { courseName } from '@/world/names';
import { dateLabel, hm, minutesOf } from '@/world/time';
import { layers as layerWords } from '../../../design/strings.json';
import { LayerSheet } from '@/timetable/LayerSheet';
import { gradeOf } from '@/world/events';
import { Chevron } from '@/ui/Icons';
import { Sheet } from '@/ui/Sheet';
import { Toggle, TextAction } from '@/ui/Controls';

export default function TimetableSettings({ prefs, onBack, onClose }: { prefs: Preferences; onBack: () => void; onClose: () => void }) {
    const [picking, setPicking] = useState(false);
    const [layering, setLayering] = useState(false);
    const [labsOpen, setLabsOpen] = useState(false);
    const [extraClass, setExtraClass] = useState('');
    const [coursesOpen, setCoursesOpen] = useState(false);
    const [calendarOpen, setCalendarOpen] = useState(false);
    const { term } = SEMESTER;
    const who = useMemo(() => ({ type: 'me' as const }), []);
    const tasks = useTasks();
    const personal = usePersonal(term.term);
    const { loaded } = useTimeline(who, prefs, true, null, tasks, personal);
    const classLabs = loaded?.sessions ?? [];
    const info = loaded?.classInfo;
    const rule = loaded?.run;
    const choices = prefs.labs ?? {};
    const sheets = [...new Map(classLabs.map(lab => [labSheet(lab), lab])).values()];
    const setChoice = (key: 'off' | 'drop' | 'skip' | 'classes', value: string, on: boolean) => writePreferences(current => {
        const list = new Set(current.labs?.[key] ?? []);
        if (on) list.add(value); else list.delete(value);
        return { ...current, labs: { ...current.labs, [key]: [...list] } };
    });
    if (calendarOpen || coursesOpen && !labsOpen) {
        const close = () => { setCalendarOpen(false); setCoursesOpen(false); };
        if (!loaded || personal.fault) return <Sheet title="我的日程" onClose={close}>
            <p role="status">{personal.fault || '正在读取本机日程…'}</p></Sheet>;
        if (calendarOpen) return <CalendarSheet line={loaded.line} className={personal.plan.courses || personal.plan.exams ? '我的日程' : prefs.class ?? '我的日程'}
            calendar={loaded.calendar} unavailable={loaded.unavailable} loading={loaded.loading} prefs={prefs} onClose={close} />;
        return <CourseManager schedule={loaded} prefs={prefs} personal={!!personal.plan.courses}
            onLabs={() => setLabsOpen(true)} onClose={close} />;
    }
    if (labsOpen) {
        const dropped = [...new Map(classLabs.filter(lab => choices.drop?.includes(labCourseKey(lab))).map(lab => [labCourseKey(lab), lab])).values()];
        const skipped = classLabs.filter(lab => choices.skip?.includes(lab.id));
        return (
            <Sheet title="实验安排" onClose={() => setLabsOpen(false)}>
                <p className="fine lead">选择参加的实验。隐藏理论课不会取消实验。</p>
                {loaded?.unavailable.includes('实验') && <div className="empty"><p>实验安排暂时无法加载</p><TextAction refresh onClick={loaded.retry}>重试</TextAction></div>}
                <h3 className="sh gap">其他班级的实验</h3>
                {(choices.classes ?? []).map(name => <div className="kv" key={name}><span className="v">{name}</span><button className="ib" onClick={() => setChoice('classes', name, false)}>移除</button></div>)}
                <div className="trow"><input className="tf" aria-label="实验班级" placeholder="如 B240402" value={extraClass} onChange={event => setExtraClass(event.target.value.toUpperCase())} /><button className="btn" disabled={!/^[A-Z]\d{6}(\([A-Z]{2}\))?$/.test(extraClass.trim())} onClick={() => { setChoice('classes', extraClass.trim(), true); setExtraClass(''); }}>添加</button></div>
                {sheets.map(lab => <button key={labSheet(lab)} className="kv" onClick={() => setChoice('off', labSheet(lab), !choices.off?.includes(labSheet(lab)))}>
                    <span className="v">{labSheet(lab)}<small>{dateLabel(publishedOn(lab.source))} 的版本 · 你的班有 {classLabs.filter(other => labSheet(other) === labSheet(lab)).length} 次</small></span><Toggle on={!choices.off?.includes(labSheet(lab))} />
                </button>)}
                {prefs.class && loaded && !loaded.loading && !loaded.unavailable.includes('实验') && !sheets.length && <p className="fine">你的班级不在已收到的实验表里。</p>}
                <a className="kv" href={formLink('data')}><span className="v">提供实验课表</span><Chevron /></a>
                {dropped.length > 0 && <h3 className="sh gap">去掉的实验</h3>}
                {dropped.map(lab => <div key={labCourseKey(lab)} className="kv"><span className="v">{courseName(lab.course.name)}<small>整门实验</small></span><button className="ib" onClick={() => setChoice('drop', labCourseKey(lab), false)}>恢复</button></div>)}
                {skipped.length > 0 && <h3 className="sh gap">不上的几次</h3>}
                {skipped.map(lab => <div key={lab.id} className="kv"><span className="v">{courseName(lab.course.name)}<small>{dateLabel(lab.date)} {hm(minutesOf(lab.start))} · {lab.project}</small></span><button className="ib" onClick={() => setChoice('skip', lab.id, false)}>恢复</button></div>)}
                {classLabs.length > 0 && <h3 className="sh gap">全部实验</h3>}
                {[...new Map(classLabs.map(lab => [labCourseKey(lab), lab])).values()].map(course => <details className="kv together" key={labCourseKey(course)}><summary><span className="v">{courseName(course.course.name)}<small>{classLabs.filter(lab => labCourseKey(lab) === labCourseKey(course)).length} 次</small></span><Chevron /></summary>
                    <button className="kv" onClick={() => setChoice('drop', labCourseKey(course), !choices.drop?.includes(labCourseKey(course)))}><span className="v">参加这门实验</span><Toggle on={!choices.drop?.includes(labCourseKey(course))} /></button>
                    {classLabs.filter(lab => labCourseKey(lab) === labCourseKey(course)).map(lab => <div className="kv" key={lab.id}><span className="v">{lab.project}<small>{dateLabel(lab.date)} {lab.start}–{lab.end} · {lab.place}</small><small>{lab.teachers.join('、')}</small></span><button className="ib" disabled={choices.off?.includes(labSheet(lab)) || choices.drop?.includes(labCourseKey(lab))} onClick={() => setChoice('skip', lab.id, !choices.skip?.includes(lab.id))}>{choices.skip?.includes(lab.id) ? '恢复' : '不参加'}</button></div>)}
                </details>)}
            </Sheet>
        );
    }
    if (layering) return <LayerSheet prefs={prefs} onClose={() => setLayering(false)} />;
    if (picking) return <Sheet title="选择班级" onClose={() => setPicking(false)}><ClassPicker onPicked={() => setPicking(false)} /></Sheet>;

    const grade = gradeOf(info?.grade, term);
    const run = rule ? scopedRun(prefs.run, term.term, rule) : null;
    const runOn = run?.on ?? (grade === 1 || grade === 2);
    return (
        <Sheet title="课表设置" onBack={onBack} onClose={onClose}>
            <button className="kv" onClick={() => setPicking(true)}><span className="k">班级</span><span className="v">{prefs.class || '选择班级'}{info?.major ? ` · ${info.major}` : ''}</span><Chevron /></button>
            <p className="fine">{term.year}–{term.year + 1} 学年第{term.number === 1 ? '一' : '二'}学期</p><button className="kv" onClick={() => setCoursesOpen(true)}><span className="v">我的课程<small>查看详情、增删课程和修改安排</small></span><Chevron /></button>
            <button className="kv" onClick={() => setLabsOpen(true)}><span className="v">实验安排</span><Chevron /></button>
            <button className="kv" onClick={() => setCalendarOpen(true)}><span className="v">导出到日历<small>下载 .ics 文件到系统日历</small></span><Chevron /></button>
            {rule && <>
                <h3 className="sh gap">早锻炼</h3>
                <button className="kv" onClick={() => updateRun(term.term, rule, { on: !runOn })}><span className="v">启用早锻炼计划<small>{grade !== null && grade <= 2 ? `本学期需完成 ${rule.required} 次` : '需要补跑时开启'}</small></span><Toggle on={runOn} /></button>
            </>}
            <button className="kv" onClick={() => setLayering(true)}><span className="v">{layerWords.title}</span><Chevron /></button>
        </Sheet>
    );
}
