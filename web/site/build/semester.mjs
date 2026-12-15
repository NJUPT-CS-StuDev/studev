import { readFileSync } from 'node:fs';

// Keep the same semester and bell times in the application as in the native packages.
// The class catalogue, public exams and holidays can each be absent.
export function semester() {
    const read = path => JSON.parse(readFileSync(path, 'utf8'));
    const { base, teaching } = read('.data/campus-release.json');
    const folder = `public${base}/teaching/${teaching}`;
    return { __SEMESTER__: JSON.stringify({ term: read(folder + '/term.json'), periods: read(folder + '/periods.json') }) };
}
