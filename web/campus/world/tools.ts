import { guide } from './config';
import { examAgenda } from './exams';
import { planning } from '../../../design/strings.json';
import definitions from '../../../server/contract/tools.json';
import { dueOn, eventsOn, type Timeline } from './events';
import { availableSlots } from './planning';
import { addDays, dateLabel, daysBetween, hm, momentNow, WEEKDAYS, weekdayOf, type Moment } from './time';
import { sanitizeTask, type Task } from './tasks';

export { definitions };
export interface TaskProposal {
    task: Omit<Task, 'id' | 'modified'>; id?: string; expected?: string;
    changes?: { title?: string; done?: boolean; note?: boolean; clearPlan?: boolean; clearDue?: boolean };
}
export function toolArguments(name: string, raw: unknown): Record<string, unknown> {
    const schema = definitions.find(tool => tool.function.name === name)?.function.parameters;
    if (!schema || !raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('工具参数无效。');
    const args = raw as Record<string, unknown>, properties = schema.properties as Record<string, { type: string; minimum?: number; maximum?: number; enum?: string[] }>;
    if (Object.keys(args).some(key => !properties[key]) || (schema.required ?? []).some(key => args[key] === undefined)) throw new Error('缺少工具参数或存在未知参数。');
    for (const [key, value] of Object.entries(args)) {
        const field = properties[key]!;
        if ((field.type === 'string' && (typeof value !== 'string' || value.length > 2000)) || (field.type === 'integer' && (!Number.isInteger(value) || typeof value !== 'number' || value < (field.minimum ?? 0) || value > (field.maximum ?? 1440))) || (field.type === 'boolean' && typeof value !== 'boolean') || (field.enum && !field.enum.includes(value as string))) throw new Error('工具参数类型或范围无效。');
    }
    return args;
}
export const toolDate = (raw: unknown) => {
    if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || addDays(raw, 0) !== raw) throw new Error('日期无效。');
    return raw;
};
export function taskProposal(args: Record<string, unknown>, tasks: readonly Task[]): TaskProposal {
    const old = args.id ? tasks.find(task => task.id === args.id && !task.deleted) : undefined;
    if (args.id && !old) throw new Error('要修改的待办不存在。');
    const next: Task = { ...(old ?? { id: 'proposal', modified: 'proposal' }), title: String(args.title).trim() };
    if (args.date !== undefined) { next.date = toolDate(args.date); next.start = args.start as number | undefined; next.end = args.end as number | undefined; }
    else { if (args.start !== undefined) next.start = args.start as number; if (args.end !== undefined) next.end = args.end as number; }
    if (args.due_date !== undefined) next.due = { ...old?.due, date: toolDate(args.due_date), ...(args.due_time !== undefined ? { time: args.due_time as number } : {}) };
    else if (args.due_time !== undefined) { if (!next.due) throw new Error('请先给出截止日期。'); next.due = { ...next.due, time: args.due_time as number }; }
    if (args.note !== undefined) next.note = String(args.note);
    if (args.done !== undefined) next.done = args.done ? old?.done ?? 'awaiting-confirmation' : undefined;
    if (!next.title || (next.date && next.start === undefined) || (next.start !== undefined && !next.date) || (next.end !== undefined && (next.start === undefined || next.end <= next.start))) throw new Error('执行安排需要有效日期、开始和结束；截止请单独指定。');
    const safe = sanitizeTask(next);
    if (!safe) throw new Error('待办草案无效。');
    const { id, modified, ...task } = safe;
    const changes: NonNullable<TaskProposal['changes']> = {};
    if (old && old.title !== task.title) changes.title = old.title;
    if (Boolean(old?.done) !== Boolean(task.done)) changes.done = Boolean(task.done);
    if (old?.note !== task.note) changes.note = true;
    if (old?.date && !task.date) changes.clearPlan = true;
    if (old?.due && !task.due) changes.clearDue = true;
    return { task, ...(old ? { id: old.id, expected: old.modified } : {}), ...(Object.keys(changes).length ? { changes } : {}) };
}

/** One user confirmation covers exactly these versions. Reject the whole selection before writing any stale edits. */
export function confirmTasks(drafts: readonly TaskProposal[], current: readonly Task[], id: () => string, when: string) {
    const versions = new Map(current.filter(task => !task.deleted).map(task => [task.id, task.modified]));
    const edits = new Set<string>();
    for (const draft of drafts) {
        if (!draft.id) continue;
        if (!draft.expected || versions.get(draft.id) !== draft.expected) throw new Error('这项待办已经修改或删除，请重新起草。');
        if (edits.has(draft.id)) throw new Error('同一项待办有多份修改，请只选一份。');
        edits.add(draft.id);
    }
    return drafts.map(draft => ({
        ...draft.task, id: draft.id ?? id(),
        ...(draft.task.done === 'awaiting-confirmation' ? { done: when } : {}),
    }));
}

/** What the tools give the model is said as people say it, so that it says it back that way: 11月16日 周一, 08:00–09:35. */
const toolDay = (date: string) => `${dateLabel(date)} ${WEEKDAYS[weekdayOf(date)]}`;
const KINDS = { class: '课', lab: '实验', exam: '考试', run: '早锻炼', task: '待办' } as const;
export function readTimeline(line: Timeline, from: string, to: string) {
    const count = daysBetween(toolDate(from), toolDate(to));
    if (count < 0 || count > 13) throw new Error('一次最多查询 14 天。');
    return Array.from({ length: count + 1 }, (_, i) => {
        const date = addDays(from, i);
        return { date, day: toolDay(date), events: eventsOn(line, date).map(event => ({ ...(event.task ? { task: event.id, done: Boolean(event.task.done) } : {}), kind: KINDS[event.kind], name: event.name, time: `${hm(event.start)}–${hm(event.end)}`, room: event.room, ...(event.avoid ? { avoid: planning[event.avoid] } : {}) })),
            due: dueOn(line, date).map(task => ({ task: task.id, title: task.title, when: task.due!.time !== undefined ? `${toolDay(task.due!.date)} ${hm(task.due!.time)}` : `${toolDay(task.due!.date)} 当天`, done: Boolean(task.done) })) };
    });
}
export function schedulingTool(line: Timeline, args: Record<string, unknown>, now: Moment = momentNow()) {
    const from = toolDate(args.from), to = toolDate(args.to);
    if (daysBetween(from, to) < 0 || daysBetween(from, to) > 13) throw new Error('一次最多排 14 天。');
    const task = args.task_id ? line.tasks.find(task => task.id === args.task_id && !task.deleted) : undefined;
    if (args.task_id && !task) throw new Error('要移动的待办不存在。');
    return availableSlots(line, { from, to, minutes: args.minutes as number, exclude: task?.id, due: task?.due }, now)
        .map(slot => ({ date: slot.date, start: slot.start, end: slot.end, day: toolDay(slot.date), time: `${hm(slot.start)}–${hm(slot.end)}`, overlaps: slot.clashes.length }));
}

/** Only the class reference may be shared with an assistant. */
export function readExams(line: Timeline, now = momentNow()) {
    const ended = new Set(examAgenda(line.exams, now).ended);
    const exams = [...line.exams].sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
        .map(exam => ({
            course: exam.course.name, date: exam.date, day: toolDay(exam.date), time: `${exam.start}–${exam.end}`,
            room: exam.location, ended: ended.has(exam),
        }));
    return { exams, note: guide.assistant, verify: guide.registrar.url, notice: guide.notices[line.term.term] ?? [] };
}
