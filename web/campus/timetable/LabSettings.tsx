import { formLink } from '@/world/product';
import { writePreferences, type Preferences } from '@/world/preferences';
import { labCourseKey, labSheet } from '@/world/labs';
import { publishedOn } from '@/world/exams';
import { courseName } from '@/world/names';
import { dateLabel, hm, minutesOf } from '@/world/time';
import { Button, Input, Row, Switch } from '@hicancan/linen-ui';
import { Sheet } from '@/ui/Sheet';
import { TextAction } from '@/ui/Controls';
import type { Loaded } from './useTimeline';
import { useState } from 'react';

export function LabSettings({ loaded, prefs, onBack, onClose }: {
    loaded: Loaded | null; prefs: Preferences; onBack: () => void; onClose: () => void;
}) {
    const [extraClass, setExtraClass] = useState('');
    const [open, setOpen] = useState<string[]>([]);
    const classLabs = loaded?.sessions ?? [];
    const choices = prefs.labs ?? {};
    const sheets = [...new Map(classLabs.map(lab => [labSheet(lab), lab])).values()];
    const setChoice = (key: 'off' | 'drop' | 'skip' | 'classes', value: string, on: boolean) => writePreferences(current => {
        const list = new Set(current.labs?.[key] ?? []);
        if (on) list.add(value); else list.delete(value);
        return { ...current, labs: { ...current.labs, [key]: [...list] } };
    });
    const courses = new Map<string, { name: string; sessions: typeof classLabs }>();
    for (const lab of classLabs) {
        const key = labCourseKey(lab);
        const course = courses.get(key);
        if (course) course.sessions.push(lab);
        else courses.set(key, { name: courseName(lab.course.name), sessions: [lab] });
    }
    const skipped = classLabs.filter(lab => choices.skip?.includes(lab.id));
    return (
        <Sheet menu="labs" title="实验安排" onBack={onBack} onClose={onClose}>
            <p className="fine lead">选择参加的实验。隐藏理论课不会取消实验。</p>
            {loaded?.unavailable.includes('实验') && <div className="empty"><p>实验安排暂时无法加载</p><TextAction refresh onClick={loaded.retry}>重试</TextAction></div>}
            <h3 className="sh gap">其他班级的实验</h3>
            {(choices.classes ?? []).map(name => <div className="kv" key={name}><span className="v">{name}</span><button className="ib" onClick={() => setChoice('classes', name, false)}>移除</button></div>)}
            <div className="lab-class-picker"><Input aria-label="实验班级" placeholder="如 B240402" value={extraClass} onChange={event => setExtraClass(event.target.value.toUpperCase())} /><Button disabled={!/^[A-Z]\d{6}(\([A-Z]{2}\))?$/.test(extraClass.trim())} onClick={() => { setChoice('classes', extraClass.trim(), true); setExtraClass(''); }}>添加</Button></div>
            {sheets.map(lab => <Row key={labSheet(lab)} title={labSheet(lab)}
                detail={`${dateLabel(publishedOn(lab.source))} 的版本 · 你的班有 ${classLabs.filter(other => labSheet(other) === labSheet(lab)).length} 次`}
                checked={!choices.off?.includes(labSheet(lab))}
                onClick={() => setChoice('off', labSheet(lab), !choices.off?.includes(labSheet(lab)))} />)}
            {prefs.class && loaded && !loaded.loading && !loaded.unavailable.includes('实验') && !sheets.length && <p className="fine">你的班级不在已收到的实验表里。</p>}
            <Row href={formLink('data')} title="提供实验课表" />
            {skipped.length > 0 && <h3 className="sh gap">不上的几次</h3>}
            {skipped.map(lab => <div key={lab.id} className="kv"><span className="v">{courseName(lab.course.name)}<small>{dateLabel(lab.date)} {hm(minutesOf(lab.start))} · {lab.project}</small></span><button className="ib" onClick={() => setChoice('skip', lab.id, false)}>恢复</button></div>)}
            {classLabs.length > 0 && <h3 className="sh gap">全部实验</h3>}
            {[...courses].map(([key, { name, sessions }]) => {
                const sheetOff = choices.off?.includes(labSheet(sessions[0]!)) ?? false;
                const attending = !choices.drop?.includes(key);
                const expanded = open.includes(key);
                return <section key={key} className="lab-course">
                    <div className="lab-heading">
                        <button type="button" className="linen-disclosure" aria-expanded={expanded}
                            onClick={() => setOpen(current => expanded ? current.filter(id => id !== key) : [...current, key])}>
                            <span className="v">{name}</span><small className="meta">{sessions.length} 次</small>
                        </button>
                        <Switch label={`参加${name}实验`} checked={!sheetOff && attending} disabled={sheetOff}
                            onChange={on => setChoice('drop', key, !on)} />
                    </div>
                    {expanded && sessions.map(lab => <Row key={lab.id} title={lab.project}
                        detail={<>{dateLabel(lab.date)} {lab.start}–{lab.end} · {lab.place}<br />{lab.teachers.join('、')}</>}
                        trailing={<Button disabled={sheetOff || !attending} onClick={() => setChoice('skip', lab.id, !choices.skip?.includes(lab.id))}>{choices.skip?.includes(lab.id) ? '恢复' : '不参加'}</Button>} />)}
                </section>;
            })}
        </Sheet>
    );
}
