import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Button, Choice, TextPicker } from '@hicancan/linen-ui';
import { planning as words } from '../../../design/strings.json';
import type { CampusEvent, Timeline } from '@/world/events';
import { usePreferences } from '@/app/usePreferences';
import { writePreferences } from '@/world/preferences';
import { changePreference, defaultAvoidance, eventPreference, preferenceKey, type Avoidance } from '@/world/schedule';

const rules = (['must', 'prefer', 'allow'] as const).map(key => ({ key, label: words[key] }));

/** Planning, drawing order and attendance have distinct actions. */
export function EventChoices({ event, line, overlaps }: { event: CampusEvent; line: Timeline; overlaps: CampusEvent[] }) {
    const { prefs } = usePreferences();
    const term = line.term.term;
    const current = eventPreference(event, term, prefs.events);
    const sitting = prefs.events?.[preferenceKey(event, term)];
    const lab = event.kind === 'lab';
    const repeat = lab || event.kind === 'class';
    const inherited = repeat ? prefs.events?.[preferenceKey(event, term, true)]?.avoid : undefined;
    const [series, setSeries] = useState(event.kind === 'class' && !sitting?.avoid);
    const [open, setOpen] = useState(false);
    const panel = useId();
    const options = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (open) options.current?.scrollIntoView({ block: 'nearest' });
    }, [open]);
    const picked = series ? inherited ?? defaultAvoidance(event) : current.avoid;
    const reset = !series && inherited ? (lab ? words.followLab : words.followCourse) : words.reset;
    const update = (value: Parameters<typeof changePreference>[3]) => writePreferences(prefs => ({
        ...prefs, events: changePreference(event, term, prefs.events, value),
    }));
    const choose = (avoid?: Avoidance) => update({ avoid, series });
    const visible = (item: CampusEvent) => !prefs.hiddenLayers?.includes(item.kind);
    return <>
        <button className="kv event-option linen-disclosure" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
            <span className="v">{words.title}</span><span>{words[current.avoid]}</span>
        </button>
        <div id={panel} ref={options} className="event-plan" hidden={!open}>
            {repeat && <div className="event-scope"><span>{words.scope}</span>
                <TextPicker label={words.scope} items={[{ key: 'once', label: words.once }, { key: 'series', label: lab ? words.lab : words.course }]}
                    selected={series ? 'series' : 'once'} onSelect={key => setSeries(key === 'series')} />
            </div>}
            <Choice label={words.title} items={rules} selected={picked} onSelect={choose} />
            <div className="event-explain"><span>{words[`${picked}Note`]}</span>
                {(series ? inherited : sitting?.avoid) && <Button variant="text" onClick={() => choose()}>{reset}</Button>}
            </div>
        </div>
        {visible(event) && overlaps.some(visible) && <button className="kv event-option" aria-pressed={!!current.layer}
            onClick={() => update({ layer: current.layer ? undefined : Date.now() })}>
            <span className="v">{words.overlap}</span><span>{current.layer ? words.unpin : words.pin}</span>
        </button>}
    </>;
}
