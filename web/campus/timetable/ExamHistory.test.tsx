import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import release from '../../../.data/campus-release.json';
import type { ExamVersion } from '@/world/facts';
import { examFileName } from '@/world/exams';
import { ExamSources } from './ExamHistory';

describe.runIf(release.exams === release.teaching)('official exam sources', () => {
    const index = () => JSON.parse(readFileSync(new URL(`../../../public${release.base}/exams/${release.exams}/index.json`, import.meta.url), 'utf8')) as { history: ExamVersion[] };
    it('groups actual adopted files under one link to each official announcement', () => {
        for (const version of index().history) {
            const html = renderToStaticMarkup(<ExamSources files={version.files} />);
            expect((html.match(/aria-label="官方公告：/g) ?? []).length).toBe(new Set(version.files.map(file => file.notice)).size);
            for (const source of version.files) {
                expect(html).toContain(`href="${source.notice}"`);
                expect(html).toContain(`href="${source.url}"`);
                expect(html).toContain(examFileName(source.file));
            }
        }
    });

    it('keeps adopted filenames and links a shared attachment once per announcement', () => {
        const version = index().history.at(-1)!;
        expect(version.files.length).toBeGreaterThan(0);
        const notices = new Set(version.files.map(file => file.notice));
        const attachment = version.files.find(file => file.url && !notices.has(file.url))?.url ?? 'https://example.edu/shared.xlsx';
        const files = version.files.map(file => ({ ...file, url: attachment }));
        const html = renderToStaticMarkup(<ExamSources files={files} />);
        expect(html.split(`href="${attachment}"`).length - 1).toBe(notices.size);
        for (const file of files) expect(html).toContain(examFileName(file.file));
        const inherited = renderToStaticMarkup(<ExamSources files={files.map(file => ({ ...file, url: file.notice }))} />);
        expect((inherited.match(/<a /g) ?? []).length).toBe(notices.size);
    });
});
