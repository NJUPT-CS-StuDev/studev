import { useState } from 'react';
import type { CampusEvent, Timeline } from '@/world/events';
import { usePreferences } from '@/world/usePreferences';
import { writePreferences } from '@/world/preferences';
import { AVOIDANCE, eventPreference, preferenceKey, type EventPreference } from '@/world/schedule';

/** Participation, planning and appearance are independent decisions. This edits only the last two. */
export function EventChoices({ event, line }: { event: CampusEvent; line: Timeline }) {
    const { prefs } = usePreferences();
    const [series, setSeries] = useState(event.kind === 'class');
    const current = eventPreference(event, line.term.term, prefs.events);
    const change = (value: EventPreference, whole = series) => writePreferences(prefs => {
        const key = preferenceKey(event, line.term.term, whole);
        const events = { ...prefs.events, [key]: { ...prefs.events?.[key], ...value } };
        if (whole && "avoid" in value) {
            const sitting = preferenceKey(event, line.term.term);
            if (sitting !== key && events[sitting]) {
                events[sitting] = { ...events[sitting], avoid: undefined };
                if (events[sitting].layer === undefined) delete events[sitting];
            }
        }
        if (!Object.values(events[key]!).some(value => value !== undefined)) delete events[key];
        return { ...prefs, events };
    });
    return <details className="event-choices">
        <summary>时间冲突 · {AVOIDANCE.find(item => item.value === current.avoid)?.name}</summary>
        {(event.kind === 'class' || event.kind === 'lab') && <label className="meta"><input type="checkbox" checked={series} onChange={event => setSeries(event.target.checked)} /> 应用到这门{event.kind === 'lab' ? '实验' : '课'}的全部时段</label>}
        <div className="picks">{AVOIDANCE.map(({ value, name }) => <button key={value} className={current.avoid === value ? 'on' : ''} onClick={() => change({ avoid: value })}>{name}</button>)}</div>
        <button className="ib" onClick={() => change({ avoid: undefined })}>恢复默认规则</button>
        <p className="meta">自动排任务时会按这个选择避开时段。上课和提醒照常。</p>
        <div className="btns">
            <button className="btn" onClick={() => change({ layer: Date.now() }, false)}>将这一次置顶</button>
            {prefs.events?.[preferenceKey(event, line.term.term)]?.layer !== undefined && <button className="btn" onClick={() => change({ layer: undefined }, false)}>取消置顶</button>}
        </div>
    </details>;
}
