import { Input, SegmentedProgress } from '@hicancan/linen-ui';
import { useState } from 'react';
import { Sheet } from '@/ui/Sheet';
import type { CalendarTerm, MorningRun } from '@/world/data';
import { planRuns, runTally, type RunPlan, type Timeline } from '@/world/events';
import { mornings, runBounds, windowOf } from '@/world/mornings';
import { updateRun, type RunWindow } from '@/world/preferences';
import { dateLabel, type Moment } from '@/world/time';

type Props = { plan: RunPlan; line: Timeline; now: Moment; calendar?: CalendarTerm; notice?: MorningRun; link?: string };

function RunEditor({ plan, line, calendar, notice, close }: Omit<Props, 'now'> & { close: () => void }) {
    const { start: min, end: max } = runBounds(line.term, calendar);
    const [draft, setDraft] = useState<RunWindow>(() => windowOf(plan.rule));
    const [adjust, setAdjust] = useState(plan.adjust);
    const { start, end, time, required } = draft;
    const invalid = !start || !end || start < min || end > max ? '请选择学期内的日期'
        : start > end ? '结束日期不能早于开始日期'
        : !time[0] || !time[1] || time[0] >= time[1] ? '结束时间应晚于开始时间'
        : !Number.isInteger(required) || required < 1 || required > 366 ? '目标次数应在 1 到 366 之间' : '';
    return <Sheet title="早锻炼计划" onClose={close}>
        <form onSubmit={event => {
            event.preventDefault();
            if (invalid) return;
            updateRun(line.term.term, plan.rule, { window: draft, adjust });
            close();
        }}>
            <div className="runfields">
                <label>开始日期<Input type="date" min={min} max={max} value={start} onChange={e => setDraft({ ...draft, start: e.target.value })} /></label>
                <label>结束日期<Input type="date" min={min} max={max} value={end} onChange={e => setDraft({ ...draft, end: e.target.value })} /></label>
                <label>开始时间<Input type="time" value={time[0]} onChange={e => setDraft({ ...draft, time: [e.target.value, time[1]] })} /></label>
                <label>结束时间<Input type="time" value={time[1]} onChange={e => setDraft({ ...draft, time: [time[0], e.target.value] })} /></label>
                <label>目标次数<Input type="number" min={1} max={366} value={required || ''} onChange={e => setDraft({ ...draft, required: Number(e.target.value) })} /></label>
            </div>
            <div className="kv"><span className="v">奖励与扣减</span><span className="stepper">
                <button type="button" className="ib" aria-label="减一次" disabled={adjust <= -200} onClick={() => setAdjust(adjust - 1)}>−</button>
                {adjust > 0 ? `+${adjust}` : adjust}
                <button type="button" className="ib" aria-label="加一次" disabled={adjust >= 200} onClick={() => setAdjust(adjust + 1)}>+</button>
            </span></div>
            <p className="meta">已排日期过了结束时间就计入已跑，点日期可取消。</p>
            {invalid && <p className="danger" role="alert">{invalid}</p>}
            <div className="btns form-actions">
                {notice && <button type="button" className="ib" onClick={() => setDraft(windowOf(notice))}>采用学校安排</button>}
                <button type="submit" className="btn go" disabled={!!invalid}>保存</button>
            </div>
        </form>
    </Sheet>;
}

export function RunProgress({ plan, now }: Pick<Props, 'plan' | 'now'>) {
    const { rule, days, adjust } = plan;
    const { tally, segments } = mornings(rule, days, adjust, now);
    const left = segments[2] + tally.need;
    const labels = [`已跑 ${tally.done}`, adjust < 0 ? `扣减 ${-adjust}` : `奖励 ${adjust}`, `已排 ${tally.planned}`, `待排 ${tally.need}`];
    return <span className="runprogress">
        <span className="runhead"><b>{left ? `还要跑 ${left} 次` : '已达目标'}</b><span>目标 {rule.required} 次</span></span>
        <SegmentedProgress label="早锻炼" value={rule.required - left} max={rule.required} description={labels.join('，')}
            parts={segments.map((amount, i) => ({ amount, className: 'runpart-' + i }))} />
        <span className="runkey">{labels.map((label, i) => <span key={i}><i aria-hidden="true" className={`runpart-${i}`} />{label}</span>)}</span>
    </span>;
}

export function RunPanel({ plan, line, now, calendar, notice, link }: Props) {
    const [editing, setEditing] = useState(false);
    const { rule } = plan;
    const tally = runTally(plan, now);
    const proposal = planRuns(plan, line, now);
    const shortage = runTally({ ...plan, days: proposal }, now).need;
    return (
        <div className="runpanel">
            <RunProgress plan={plan} now={now} />
            <div className="runperiod meta">
                <span>{dateLabel(rule.start)} – {dateLabel(rule.end)} · {rule.time.join('–')}</span>
                {link && <a href={link} target="_blank" rel="noopener noreferrer">学校通知 ↗</a>}
            </div>
            <div className="btns">
                <button className="btn" onClick={() => setEditing(true)}>调整计划</button>
                <button className="btn go" disabled={!tally.planned && (!tally.need || shortage === tally.need)}
                    onClick={() => updateRun(line.term.term, rule, { days: proposal })}>{tally.planned ? '重新安排' : '自动安排'}</button>
            </div>
            {shortage > 0 && <div className="meta" role="status">{!tally.planned && shortage === tally.need ? '这段时间已没有可排的日期' : `排满还差 ${shortage} 次`}</div>}
            {editing && <RunEditor line={line} plan={plan} calendar={calendar} notice={notice} close={() => setEditing(false)} />}
        </div>
    );
}
