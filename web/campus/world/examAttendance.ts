import type { Exam } from './facts';
import { query } from './core';

/** Public row ids are for provenance. A class choice belongs to a printed sitting. */
export function classExam(exam: Exam) {
    const text = [exam.id, exam.course.code, exam.course.name, exam.campus, exam.location, exam.date, exam.start, exam.end].join('\0');
    const key = query('studev_class_exam', [...Array<number>(48).fill(0), ...Array.from({ length: text.length }, (_, i) => text.charCodeAt(i))]);
    return String.fromCharCode(...key.subarray(1, 1 + key[0]!));
}

export function examAttendance(exams: Exam[], choices: Readonly<Record<string, boolean | undefined>>) {
    const attending: Exam[] = [], skipped: Exam[] = [];
    const filter = Object.values(choices).includes(false);
    for (const exam of exams) {
        const absent = exam.skipped || filter && choices[classExam(exam)] === false;
        (absent ? skipped : attending).push(exam);
    }
    return { attending, skipped };
}
