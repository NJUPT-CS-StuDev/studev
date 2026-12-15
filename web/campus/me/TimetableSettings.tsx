import { usePersonal } from '@/timetable/personal/usePersonal';
import { SEMESTER } from '@/world/config';
import { useMemo, useState } from 'react';
import { scopedRun } from '@/world/mornings';
import { updateRun, type Preferences } from '@/world/preferences';
import { LabSettings } from '@/timetable/LabSettings';
import { CalendarSheet } from '@/timetable/CalendarSheet';
import { useTimeline } from '@/timetable/useTimeline';
import { useTasks } from '@/app/useTasks';
import { layers as layerWords } from '../../../design/strings.json';
import { LayerSheet } from '@/timetable/LayerSheet';
import { gradeOf } from '@/world/events';
import { Chevron } from '@/ui/Icons';
import { Sheet } from '@/ui/Sheet';
import { Toggle, TextAction } from '@/ui/Controls';

export default function TimetableSettings({ prefs, onBack, onClose }: { prefs: Preferences; onBack: () => void; onClose: () => void }) {
    const [layering, setLayering] = useState(false);
    const [labsOpen, setLabsOpen] = useState(false);
    const [calendarOpen, setCalendarOpen] = useState(false);
    const { term } = SEMESTER;
    const who = useMemo(() => ({ type: 'me' as const }), []);
    const tasks = useTasks();
    const personal = usePersonal(term.term);
    const { loaded } = useTimeline(who, prefs, true, null, tasks, personal);
    const info = loaded?.classInfo;
    const rule = loaded?.run;
    if (calendarOpen) {
        const close = () => setCalendarOpen(false);
        if (!loaded || personal.fault) return <Sheet title="导出日程" onClose={close}>
            <p role="status">{personal.fault || '正在读取本机日程…'}</p></Sheet>;
        return <CalendarSheet line={loaded.line} className={personal.plan.courses || personal.plan.exams ? '我的日程' : prefs.class ?? '我的日程'}
            calendar={loaded.calendar} unavailable={loaded.unavailable} loading={loaded.loading} prefs={prefs} onClose={close} />;
    }
    if (labsOpen) return <LabSettings loaded={loaded} prefs={prefs} onBack={() => setLabsOpen(false)} onClose={onClose} />;
    if (layering) return <LayerSheet prefs={prefs} onClose={() => setLayering(false)} />;

    const grade = gradeOf(info?.grade, term);
    const run = rule ? scopedRun(prefs.run, term.term, rule) : null;
    const runOn = run?.on ?? (grade === 1 || grade === 2);
    return (
        <Sheet menu="timetable" title="课表设置" onBack={onBack} onClose={onClose}>
            <p className="fine">{term.year}–{term.year + 1} 学年第{term.number === 1 ? '一' : '二'}学期</p>
            <button data-action="LabsOpen" className="kv" onClick={() => setLabsOpen(true)}><span className="v">实验安排</span><Chevron /></button>
            <button data-action="CalendarOpen" className="kv" onClick={() => setCalendarOpen(true)}><span className="v">导出到日历<small>下载 .ics 文件到系统日历</small></span><Chevron /></button>
            {rule && <>
                <h3 className="sh gap">早锻炼</h3>
                <button className="kv" onClick={() => updateRun(term.term, rule, { on: !runOn })}><span className="v">启用早锻炼计划<small>{grade !== null && grade <= 2 ? `本学期需完成 ${rule.required} 次` : '需要补跑时开启'}</small></span><Toggle on={runOn} /></button>
            </>}
            <button data-action="Layering" className="kv" onClick={() => setLayering(true)}><span className="v">{layerWords.title}</span><Chevron /></button>
        </Sheet>
    );
}
