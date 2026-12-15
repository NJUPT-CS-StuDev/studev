import type { Exam } from '@/world/facts';

// Only a student's explicit exclusions can remove exams from the selected source.

/** The exams one sits: all of them, but those one has explicitly said one does not take. */
export function attendingExams(exams: Exam[], choices: Readonly<Record<string, boolean | undefined>>): Exam[] {
    return exams.filter(exam => !exam.skipped && choices[exam.id] !== false);
}

/** The exams one has taken away, kept to show greyed and to restore. */
export function skippedExams(exams: Exam[], choices: Readonly<Record<string, boolean | undefined>>): Exam[] {
    return exams.filter(exam => exam.skipped || choices[exam.id] === false);
}
