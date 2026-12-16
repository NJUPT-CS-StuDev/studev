import { useCallback, useState } from 'react';
import { Button, Confirm, Row } from '@hicancan/linen-ui';
import { useSource } from '@/app/useSource';
import type { Timeline } from '@/world/events';
import { dateLabel } from '@/world/time';
import { newTaskId, readTasks, saveTask, TASK_NOT_SAVED } from '@/world/tasks';
import { schedule as words } from '../../../../design/strings.json';
import { suggestions } from '../personal/reader';

export function TaskIdeas({ line, today, ignored, onResolve }: {
    line: Timeline; today: string; ignored: readonly string[]; onResolve: (key: string) => boolean;
}) {
    const [error, setError] = useState('');
    const [open, setOpen] = useState(false);
    const [chosen, choose] = useState<string>();
    const load = useCallback(() => suggestions(line, today, ignored), [line, today, ignored]);
    const result = useSource(open ? load : undefined);
    const ideas = result.state === 'available' ? result.value : [];
    const current = ideas.find(item => item.key === chosen);
    if (!line.exams.some(e => e.date > today) && !line.labs.some(e => e.date >= today)) return null;
    return <details className="task-ideas" onToggle={event => setOpen(event.currentTarget.open)}>
        <summary>{words.taskIdeas}</summary>
        {result.state === 'loading' && <p className="fine" role="status">正在整理建议…</p>}
        {result.state === 'unavailable' && <Button variant="text" onClick={result.retry}>重新加载建议</Button>}
        {result.state === 'available' && !ideas.length && <p className="fine" role="status">暂无建议</p>}
        {error && <p role="alert">{error}</p>}
        {ideas.map(item => <Row key={item.key} title={item.title}
            detail={dateLabel(item.eventDate) + (item.key.startsWith('exam:') ? ' 考试' : ' 实验')}
            trailing={<span className="linen-actions">
                <Button variant="text" onClick={() => setError(onResolve(item.key) ? '' : '未能忽略这条建议，请检查浏览器存储。')}>忽略</Button>
                <Button onClick={() => { setError(''); choose(item.key); }}>{words.addTaskIdea}</Button>
            </span>} />)}
        {current && <Confirm title={words.addTaskIdea} accept="保存" cancel="取消" onCancel={() => choose(undefined)}
            onAccept={() => {
                choose(undefined);
                const { title, course } = current;
                if (!readTasks().some(t => !t.deleted && t.title === title)) {
                    if (!saveTask({ id: newTaskId(), title, course, order: -Date.now() })) {
                        setError(TASK_NOT_SAVED);
                        return;
                    }
                }
                if (!onResolve(current.key)) setError('待办已保存，但未能记住这条建议的来源。');
            }}>
            <strong>{current.title}</strong>
            <p>{words.taskIdeaTiming}</p>
        </Confirm>}
    </details>;
}
