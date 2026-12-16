import { requestConfirmation } from '@hicancan/linen-ui';
import { guide, help } from '@/world/config';
import { useCallback, useState } from 'react';
import { schedule as words } from '../../../../design/strings.json';
import { academicData } from '@/world/data';
import type { Exam, TeachingMeeting } from '@/world/facts';
import { useSource } from '@/app/useSource';
import { Chevron } from '@/ui/Icons';
import { related, manual } from './reader';
import type { Personal } from './usePersonal';
import type { LinkBasis, Seat } from '@/world/plan';

function basis(reason: LinkBasis) {
    return reason === 'name' ? words.relatedName : reason === 'campus' ? words.relatedCampus : words.relatedCode;
}

export function CourseExams({ meeting, exams, onOpen }: {
    meeting: TeachingMeeting; exams: Exam[]; onOpen: (exam: Exam) => void;
}) {
    const load = useCallback(() => related([meeting], exams), [meeting, exams]);
    const value = useSource(exams.length ? load : undefined);
    if (value.state !== 'available') return null;
    const links = new Map(value.value.links.map(link => [link.exam, link.basis]));
    return <>{exams.filter(e => links.has(e.id)).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)).map(e => {
        const match = links.get(e.id)!;
        return <button key={e.id} className="kv" onClick={() => onOpen(e)}>
            <span className="k">{match === 'code' ? '考试' : '相关考试'}</span>
            <span className="v">{e.date} {e.start}–{e.end}<small>{[e.location, match !== 'code' && basis(match)].filter(Boolean).join(' · ')}</small></span>
            <Chevron />
        </button>;
    })}</>;
}

export function AddSitting({ term, personal, seat }: { term: string; personal: Personal; seat: Seat }) {
    const [busy, setBusy] = useState(false);
    const [issue, setIssue] = useState('');
    return <><button className="text-action" disabled={busy} onClick={async () => {
        if (!await requestConfirmation({
            title: words.relatedConfirm, detail: [seat.name, seat.date + ' ' + seat.start + '–' + seat.end, seat.campus + ' ' + seat.location].join('\n'),
            accept: '确认加入', cancel: '取消',
        })) return;
        setBusy(true);
        try { personal.save(await manual(term, personal.plan, undefined, seat)); }
        catch (e) { setIssue(e instanceof Error ? e.message : '未能保存，请重试。'); }
        finally { setBusy(false); }
    }}>{words.relatedAdd}</button>{issue && <span role="alert">{issue}</span>}</>;
}

export function RelatedExams({ courses, exams, term, personal }: {
    courses: TeachingMeeting[]; exams: Exam[]; term: string; personal: Personal;
}) {
    const { examsPublished, loadExams } = academicData(term);
    const load = useCallback(async () => related(courses, exams, await loadExams()), [courses, exams, loadExams]);
    const result = useSource(examsPublished && courses.length ? load : undefined);
    if (result.state !== 'available' || !result.value.suggestions.length) return null;
    const groups = result.value.suggestions;
    return <details className="related-exams">
        <summary>{words.relatedTitle} · {groups.length} 门</summary>
        <p className="fine">{guide.related}</p>
        {groups.map(({ name, code, campus, basis: method, sessions, options }) => {
            const note = sessions > 1 ? help.relatedMultiple : options.length > 1 ? help.relatedRooms : help.relatedOne;
            return <details key={[code, campus, name].join('/')}>
                <summary>{name} · {sessions > 1 ? sessions + ' 个时间' : options.length + ' 个考场'}</summary>
                <p className="fine">{[basis(method), code, campus].filter(Boolean).join(' · ')}</p>
                {note && <p>{note}</p>}
                {options.map(row => <div className="kv" key={JSON.stringify(row)}>
                    <span className="v">{row.date} {row.start}–{row.end}<small>{row.campus} {row.location}</small></span>
                    <AddSitting term={term} seat={row} personal={personal} />
                </div>)}
            </details>;
        })}
    </details>;
}
