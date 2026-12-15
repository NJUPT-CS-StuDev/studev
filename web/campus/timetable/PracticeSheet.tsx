import type { Practice, TeachingTerm } from '@/world/facts';
import { weeksText } from '@/world/exams';
import { practiceName, practiceProgress, practiceResourceName, practiceTeachers } from '@/world/practice';
import { dateLabel } from '@/world/time';
import { Sheet } from '@/ui/Sheet';
import { CourseResources, Teachers } from './EventSheet';

/** One piece of practice coursework: who leads it, which weeks, how far along, and the course's resources. */
export function PracticeSheet({ practice, term, week, hidden, onToggle, onClose }: {
    hidden?: boolean; onToggle?: () => void; practice: Practice; term: TeachingTerm; week: number | null; onClose: () => void }) {
    const name = practiceName(practice);
    const progress = practiceProgress(practice.weeks, week);
    const first = term.weeks.find(item => item.week === Math.min(...practice.weeks));
    const last = term.weeks.find(item => item.week === Math.max(...practice.weeks));
    return (
        <Sheet title={<><span className="tag practice">实践</span>{name}</>} onClose={onClose}>
            <div className="kv"><span className="k">周次</span><span className="v">{weeksText(practice.weeks)}{first && last && <small>{dateLabel(first.start)} – {dateLabel(last.end)}</small>}</span></div>
            <div className="kv"><span className="k">进度</span><span className={`v progress ${progress.state}`}>{progress.text}</span></div>
            <Teachers names={practiceTeachers(practice)} />
            <div className="kv"><span className="k">安排</span><span className="v">无固定课时<small>时间和地点请向指导老师确认。</small></span></div>
            <CourseResources course={practiceResourceName(practice)} />
            {onToggle && <button className={hidden ? 'btn wide' : 'btn wide danger'} onClick={onToggle}>{hidden ? '恢复这门课' : '不上这门课'}</button>}
        </Sheet>
    );
}
