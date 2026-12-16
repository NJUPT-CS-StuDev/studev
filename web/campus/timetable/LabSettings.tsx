import type { Lab } from '@/world/facts';
import { when, type Plan } from '@/world/plan';
import type { Personal } from './personal/usePersonal';
import { labPrompt, parseLabs, type ImportDraft } from './personal/reader';
import { writePreferences, type Preferences } from '@/world/preferences';
import { labCourseKey } from '@/world/labs';
import { courseName } from '@/world/names';
import { dateLabel, hm, minutesOf } from '@/world/time';
import { Button, Textarea, Row, Switch } from '@hicancan/linen-ui';
import { Sheet } from '@/ui/Sheet';
import { TextAction } from '@/ui/Controls';
import type { Loaded } from './useTimeline';
import { useState } from 'react';

const describe = (lab: Lab) => [lab.date, lab.start + '–' + lab.end, lab.course.name, lab.project, lab.location, ...lab.teachers].join(' · ');

export function LabSettings({ personal, loaded, prefs, onBack, onClose }: {
    personal: Personal; loaded: Loaded | null; prefs: Preferences; onBack: () => void; onClose: () => void;
}) {
    const { plan } = personal;
    const [input, setInput] = useState('');
    const [fallback, setFallback] = useState('');
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const [preview, setPreview] = useState<ImportDraft & { before: Plan }>();
    const run = async (action: () => Promise<void>) => {
        setMessage(''); setBusy(true);
        try { await action(); }
        catch (e) { setMessage(e instanceof Error ? e.message : '请重新核对实验表。'); }
        finally { setBusy(false); }
    };
    const copy = () => run(async () => {
        const prompt = await labPrompt(loaded!.term.term, prefs.class);
        try { await navigator.clipboard.writeText(prompt); setMessage('提示词已复制'); setFallback(''); }
        catch { setFallback(prompt); setMessage('请手动复制提示词'); }
    });
    const check = () => run(async () => {
        const draft = await parseLabs(loaded!.term, loaded!.periods, plan, input);
        if (draft.changes.every(c => c.kind === 'kept')) setMessage('实验安排没有变化');
        else setPreview({ ...draft, before: plan });
    });
    const clear = () => {
        const { labs, ...next } = plan;
        setMessage('');
        setPreview({ before: plan, next, changes: labs!.rows.map((_, before) =>
            ({ kind: 'removed', before, after: null, recheck: false, hidden: false })) });
    };
    const confirm = () => run(async () => {
        if (!preview || JSON.stringify(preview.before) !== JSON.stringify(plan)) throw new Error('日程已更新，请重新预览。');
        personal.save(preview.next);
        setInput(''); setPreview(undefined);
        setMessage(preview.next.labs ? '实验表已导入' : '实验表已移除');
    });
    const [open, setOpen] = useState<string[]>([]);
    const classLabs = loaded?.sessions ?? [];
    const choices = prefs.labs ?? {};
    const setChoice = (key: 'drop' | 'skip', value: string, on: boolean) => writePreferences(current => {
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
            {message && <p role="status" className="fine">{message}</p>}
            {preview ? <>
                <h3 className="sh">核对实验安排</h3>
                <div className="personal-list">{preview.changes.filter(c => c.kind !== 'kept').map((c, i) =>
                    <div key={i} className="import-row">
                        <b>{c.kind === 'removed' ? '移除' : c.kind === 'changed' ? '调整' : '新增'}</b>
                        {c.after !== null && <p>{describe(preview.next.labs!.rows[c.after]!)}</p>}
                        {c.before !== null && <small>{c.kind === 'changed' && '原安排 · '}{describe(preview.before.labs!.rows[c.before]!)}</small>}
                    </div>)}</div>
                <div className="lab-class-picker"><Button onClick={() => { setPreview(undefined); setMessage(''); }}>返回修改</Button>
                    <Button disabled={busy} onClick={confirm}>{preview.next.labs ? '确认导入' : '确认移除'}</Button></div>
            </> : <>
            <p className="fine lead">实验默认不加入日程。把提示词和班级最新的实验表或截图一起发给 AI，再把结果粘贴到这里。</p>
            <TextAction disabled={busy || !loaded} onClick={copy}>复制提示词</TextAction>
            {fallback && <Textarea rows={4} aria-label="实验表提示词" value={fallback} readOnly onFocus={e => e.target.select()} />}
            <Textarea rows={4} aria-label="实验表 JSON" placeholder="粘贴 AI 返回的 JSON" value={input} disabled={busy}
                onChange={e => { setInput(e.target.value); setMessage(''); }} />
            <p className="fine">请提供每门课的完整安排。导入会替换同名课程，其他课程保留。</p>
            <Button disabled={!loaded || busy || !input.trim()} onClick={check}>预览实验表</Button>
            {plan.labs && <Row title={classLabs.length + ' 次实验'} detail={when(plan.labs.at) + ' 导入'}
                trailing={<TextAction onClick={clear}>移除实验表</TextAction>} />}
            {skipped.length > 0 && <h3 className="sh gap">不上的几次</h3>}
            {skipped.map(lab => <div key={lab.id} className="kv"><span className="v">{courseName(lab.course.name)}<small>{dateLabel(lab.date)} {hm(minutesOf(lab.start))} · {lab.project}</small></span><button className="ib" onClick={() => setChoice('skip', lab.id, false)}>恢复</button></div>)}
            {classLabs.length > 0 && <h3 className="sh gap">全部实验</h3>}
            {[...courses].map(([key, { name, sessions }]) => {
                const attending = !choices.drop?.includes(key);
                const expanded = open.includes(key);
                return <section key={key} className="lab-course">
                    <div className="lab-heading">
                        <button type="button" className="linen-disclosure" aria-expanded={expanded}
                            onClick={() => setOpen(current => expanded ? current.filter(id => id !== key) : [...current, key])}>
                            <span className="v">{name}</span><small className="meta">{sessions.length} 次</small>
                        </button>
                        <Switch label={`参加${name}实验`} checked={attending}
                            onChange={on => setChoice('drop', key, !on)} />
                    </div>
                    {expanded && sessions.map(lab => <Row key={lab.id} title={lab.project}
                        detail={<>{dateLabel(lab.date)} {lab.start}–{lab.end} · {lab.place}<br />{lab.teachers.join('、')}</>}
                        trailing={<Button disabled={!attending} onClick={() => setChoice('skip', lab.id, !choices.skip?.includes(lab.id))}>{choices.skip?.includes(lab.id) ? '恢复' : '不参加'}</Button>} />)}
                </section>;
            })}
            </>}
        </Sheet>
    );
}
