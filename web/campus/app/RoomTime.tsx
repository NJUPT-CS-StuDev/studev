import { Button } from '@hicancan/linen-ui';
import { Back, Chevron, Cross } from '@/ui/Icons';
import { addDays, dateLabel, hm, momentText, WEEKDAYS, weekdayOf, type Moment } from '@/world/time';

export function RoomTime({ moment, now, holiday, onChange, onClose }: {
    moment: Moment; now: Moment; holiday?: string;
    onChange: (date: string, min: number) => void;
    onClose?: () => void;
}) {
    const today = moment.date === now.date;
    return <div className="rooms-when">
        <time dateTime={momentText(moment)}>
            <b>{hm(moment.min)}</b>
            <span className="rdate">{today ? '今天' : WEEKDAYS[weekdayOf(moment.date)]} {dateLabel(moment.date)}{holiday && ` · ${holiday}`}</span>
        </time>
        <div className="time-nav" role="group" aria-label="日期切换">
            <Button variant="quiet" aria-label="前一天" onClick={() => onChange(addDays(moment.date, -1), moment.min)}><Back /></Button>
            <Button variant="quiet" aria-current={today && moment.min === now.min ? 'time' : undefined} onClick={() => onChange(now.date, now.min)}>现在</Button>
            <Button variant="quiet" aria-label="后一天" onClick={() => onChange(addDays(moment.date, 1), moment.min)}><Chevron /></Button>
            {onClose && <Button variant="quiet" aria-label="关闭" onClick={onClose}><Cross /></Button>}
        </div>
    </div>;
}
