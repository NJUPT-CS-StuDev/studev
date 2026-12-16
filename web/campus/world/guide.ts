/** A complete editorial edition. Missing notices are withdrawals, never merged with older text. */
interface SchoolLink { label: string; url: string }
const phrases = ['title', 'check', 'personal', 'official', 'assistant', 'missing', 'review', 'related'] as const;
export interface Guide extends Record<typeof phrases[number], string> {
    registrar: SchoolLink; bulletin: SchoolLink;
    notices: Record<string, string[]>;
    exams: string[]; courses: string[];
    short_courses: Record<string, string>;
}

const fields = new Set<string>([...phrases, 'registrar', 'bulletin', 'notices', 'exams', 'courses', 'short_courses'] satisfies (keyof Guide)[]);

export function validGuide(value: unknown): value is Guide {
    const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0 && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(v);
    const lines = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every(text);
    const record = (v: unknown) => v != null && typeof v === 'object' && !Array.isArray(v);
    const link = (v: SchoolLink) => record(v) && Object.keys(v).length === 2 && text(v.label) && text(v.url)
        && /^https?:\/\/(?:[a-z0-9-]+\.)*njupt\.edu\.cn\/[^\s\\]*$/.test(v.url);
    const g = value as Guide;
    return record(g) && Object.keys(g).every(key => fields.has(key)) && link(g.registrar) && link(g.bulletin)
        && phrases.every(key => text(g[key]))
        && lines(g.courses) && lines(g.exams) && record(g.short_courses)
        && Object.entries(g.short_courses).every(([key, label]) => text(key) && text(label))
        && record(g.notices) && Object.entries(g.notices).every(([term, body]) =>
            /^\d{4}-\d{4}-[12]$/.test(term) && Number(term.slice(5, 9)) === Number(term.slice(0, 4)) + 1 && lines(body));
}
