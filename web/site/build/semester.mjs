import { readFileSync } from 'node:fs';

import { schedules } from '../../campus/world/semester.ts';

// Keep the same semester and bell times in the application as in the native packages.
// The class catalogue, public exams and holidays can each be absent.
export function semester() {
    const read = path => JSON.parse(readFileSync(path, 'utf8'));
    const release = read('.data/campus-release.json');
    const calendar = read(`public${release.base}/calendar.json`);
    const semesters = schedules(release, calendar.terms).map(({ teaching, exams, labs, start }) => {
        const folder = `public${release.base}/teaching/${teaching}`;
        const term = read(folder + '/term.json');
        if (start && term.weeks[0].start !== start) throw new Error('term does not start on the calendar date');
        return { term, periods: read(folder + '/periods.json'), exams, labs };
    });
    return { __ACADEMIC_YEAR__: JSON.stringify({ calendar: calendar.terms, semesters, guide: calendar.guide }) };
}
