import { Input, requestConfirmation } from '@hicancan/linen-ui';
import { useState } from 'react';
import { schedule as words } from '../../../../design/strings.json';
import { manual } from './reader';
import { effective, type Plan, type Seat } from '@/world/plan';

const fields = [
    ['name', words.examName, 'text'], ['date', words.examDate, 'date'],
    ['start', words.examStartTime, 'time'], ['end', words.examEndTime, 'time'],
    ['campus', words.examCampus, 'text'], ['location', words.examRoom, 'text'],
    ['code', words.examCode, 'text'],
] as const;

export function ManualExam({ term, plan, index, busy, onSave }: {
    term: string; plan: Plan; index?: number; busy: boolean; onSave: (draft: Promise<Plan>) => void;
}) {
    const [before] = useState(plan);
    const item = index == null ? undefined : before.exams?.added?.[index];
    const row = item && effective(item);
    const changed = JSON.stringify(before) !== JSON.stringify(plan);
    return <form className="exam-editor" onSubmit={event => {
        event.preventDefault();
        if (changed || busy) return;
        const data = new FormData(event.currentTarget);
        const value = (field: keyof Seat) => String(data.get(field) ?? '').trim();
        const seat: Seat = {
            name: value('name'), date: value('date'), start: value('start'), end: value('end'),
            campus: value('campus'), location: value('location'), code: value('code'),
        };
        onSave(manual(term, before, index, seat));
    }}>
        {fields.map(([field, label, type]) => {
            const optional = field === 'code' || field === 'campus' || field === 'location';
            return <label key={field} className={field === 'name' || field === 'date' || field === 'code' ? 'full' : undefined}>
                {label}<Input type={type} name={field} defaultValue={row?.[field]} required={!optional}
                    maxLength={field === 'code' || field === 'campus' ? 40 : 120}
                    placeholder={optional ? words.examOptional : undefined} />
            </label>;
        })}
        {changed && <p className="full" role="alert">日程已更新，请重新打开这场考试。</p>}
        <div className="personal-actions full">
            <button type="submit" disabled={busy || changed} className="ib primary">{words.examSave}</button>
            {row && <button className="text-action danger" disabled={busy || changed} type="button" onClick={async () => {
                if (await requestConfirmation({
                    title: '删除「' + row.name + '」这场手动添加的考试？',
                    accept: '删除', cancel: '取消', destructive: true,
                })) onSave(manual(term, before, index));
            }}>{words.removeExam}</button>}
        </div>
    </form>;
}
