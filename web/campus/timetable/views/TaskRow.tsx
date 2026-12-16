import type { HTMLAttributes } from 'react';
import { Row } from '@hicancan/linen-ui';
import { toggleDone, type Task } from '@/world/tasks';

type CheckProps = { task: Task; setFailed: (failed: boolean) => void };

export function TaskCheck({ task, setFailed }: CheckProps) {
    return <button type="button" className="tmark"
        aria-label={task.done ? '标为未完成' : '完成'} aria-description={task.title}
        onClick={() => setFailed(!toggleDone(task))}>
        <span aria-hidden="true" className={task.done ? 'tcheck on' : 'tcheck'} />
    </button>;
}

type TaskRowProps = HTMLAttributes<HTMLDivElement> & CheckProps & { onTask: (task: Task) => void };

export function TaskRow({ task, onTask, setFailed, children, ...row }: TaskRowProps) {
    return <div className={`trow-i p${task.priority ?? 0}`} {...row}>
        <TaskCheck task={task} setFailed={setFailed} />
        <Row className="tmain" title={<span className={task.done ? 'task-done' : ''}>{task.title}</span>}
            trailing={<span className="tmeta">{children}</span>} onClick={() => onTask(task)} />
    </div>;
}
