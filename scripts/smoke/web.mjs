// Use the built site in an isolated Edge context; changes touch this test's local preferences only.
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { scheduleSync } from './sync-web.mjs';
import { inspectAiTrace } from './ai-web.mjs';
import { campusPointer, CAMPUS_POINTER_V5_PATH, V5_BROWSER_RELEASE_CACHE, V5_DATA_CACHE } from '../../web/campus/world/release.ts';

const root = resolve(import.meta.dirname, '../..');
const origin = new URL(process.env.STUDEV_WEB_URL || 'http://127.0.0.1:4322');
const output = process.env.STUDEV_WEB_SMOKE_DIR || 'D:\\Temp\\codex\\studev-web-experience';
await mkdir(output, { recursive: true });
const release = JSON.parse(await readFile(join(root, '.data/campus-release.json'), 'utf8'));
const product = JSON.parse(await readFile(join(root, 'product.json'), 'utf8'));
const dataOrigin = new URL(product.campusOrigin);
const { schedule: scheduleCopy, world: worldCopy } = JSON.parse(await readFile(join(root, 'design/strings.json'), 'utf8'));
const knowledge = JSON.parse(await readFile(join(root, `public${release.base}/knowledge/knowledge.json`), 'utf8'));
const teaching = JSON.parse(await readFile(join(root, `public${release.base}/teaching/${release.teaching}/classes.json`), 'utf8'));
const { terms: schoolTerms, guide } = JSON.parse(await readFile(join(root, 'public' + release.base + '/calendar.json'), 'utf8'));
const person = teaching.find(item => item.id === 'B240402');
assert(person, 'The released class is available for the actual UI test');
const { labs } = JSON.parse(await readFile(join(root, 'public', release.base, 'labs', release.labs, 'classes', person.id + '.json'), 'utf8'));
const lastLab = labs.toSorted((a, b) => a.date.localeCompare(b.date)).at(-1);
const examIndex = JSON.parse(await readFile(join(root, `public/data/${release.version}/exams/${release.exams}/index.json`), 'utf8'));
const examChanges = JSON.parse(await readFile(join(root, `public/data/${release.version}/exams/${release.exams}/changes.json`), 'utf8'));
const affectedExam = examChanges.find(change => teaching.some(klass => klass.id === change.class));
const latestExam = examIndex.history.at(-1);
const ownExamChanges = examChanges.filter(change => change.version === latestExam.id && change.class === person.id);
const examImpact = Object.entries({ added: '新增', changed: '调整', removed: '已移除' })
    .map(([kind, label]) => [label, ownExamChanges.filter(change => change.change === kind).length])
    .filter(([, n]) => n).map(([label, n]) => `${label} ${n} 门`)[0] ?? scheduleCopy.classUnchanged;
assert(affectedExam && examIndex.history.some(version => version.baseline), 'the released exam history has a baseline and a real affected class');
const ownMeetings = JSON.parse(await readFile(join(root, `public/data/${release.version}/teaching/${release.teaching}/classes/B240402.json`), 'utf8')).meetings;
const navigationMeeting = ownMeetings.find(meeting => meeting.teachers.length > 0 && meeting.course.code);
const examCatalogue = JSON.parse(await readFile(join(root, `public/data/${release.version}/exams/${release.exams}/exams.json`), 'utf8'));
const navigationExam = examCatalogue[0];
const military = knowledge.topics.find(topic => topic.id === '军事理论/现代国防观');
assert(military);
const groups = new Map();
for (const ref of military.references) groups.set(ref.material, [...(groups.get(ref.material) || []), ref]);
const [materialPath, references] = [...groups].sort((left, right) => right[1].length - left[1].length)[0];
const material = knowledge.materials.find(item => item.path === materialPath);
const sports = knowledge.courses.find(item => item.name === '体育理论');
assert(material && sports && references.length > 3);

const results = [];
const timeout = 30_000;
const avatarBundles = new Set();
for (const name of await readdir(join(root, 'dist', '_astro'))) {
    if (name.endsWith('.js') && (await readFile(join(root, 'dist', '_astro', name), 'utf8')).includes('data-me-name')) avatarBundles.add(name);
}
assert(avatarBundles.size, 'the built personal-menu implementation is available for cold loading acceptance');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const site = process.env.STUDEV_MAP_SMOKE_DATA_DIR && await (await import('./map-production.mjs')).serveSnapshot(root, release.version);
async function webContext(options) {
    const context = await browser.newContext(options);
    if (site) await context.route(dataOrigin.origin + '/**', site.route);
    return context;
}
async function closeWebContext(context) {
    // A map tile may still be streaming through route.fetch after its first frame.
    await context.unrouteAll({ behavior: 'wait' });
    await context.close();
}
let active;
const log = step => { results.push(step); console.log(`ok  ${step}`); };
async function prefs(page) { return page.evaluate(() => JSON.parse(localStorage.getItem('studev_prefs') || '{}')); }
async function screenshot(page, name) { await page.screenshot({ path: join(output, `${name}.png`), fullPage: false, animations: 'disabled' }); }
async function closeSheet(page) { await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).last().click(); }
async function heading(page, name) { await page.getByRole('heading', { name, exact: true, level: 2 }).waitFor({ state: 'visible' }); }
async function inputFocus(control) {
    assert(await control.evaluate(node => {
        const group = node.closest('.linen-input-group');
        if (!group || document.activeElement !== node) return false;
        const [marked, bare] = node.matches('button') ? [node, group] : [group, node];
        const ring = getComputedStyle(marked);
        return parseFloat(ring.outlineWidth) > 0 && ring.outlineColor !== ring.backgroundColor
            && getComputedStyle(bare).outlineStyle === 'none';
    }), `one visible focus ring for ${control}`);
}
async function openCourses(page) {
    await page.locator('[data-me]').click();
    await page.locator('[role="dialog"] .profile-menu .account-link').waitFor({ state: 'visible' });
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('button', { name: /^日程管理/ }).click();
    await heading(page, '日程管理');
    await sheet.getByRole('button', { name: /^课程/ }).click();
    await heading(page, '课程');
    await page.getByRole('button', { name: /^查看课程详情：/ }).first().waitFor({ state: 'visible' });
}
/** The app and the user's own timetable must survive loss of the entire public host. */
async function localTimetable() {
    const context = await webContext({ viewport: { width: 1120, height: 706 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
    const page = await context.newPage();
    active = page;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await context.route(dataOrigin.origin + '/**', route => route.fulfill({ status: 503 }));
    const term = JSON.parse(await readFile(join(root, 'public', release.base, 'teaching', release.teaching, 'term.json'), 'utf8'));
    const week = new URL('/?scale=week&t=' + term.weeks[0].start, origin).href;
    await page.goto(week, { waitUntil: 'domcontentloaded' });
    const manage = page.locator('.timetable-page .linen-header').getByRole('button', { name: scheduleCopy.management, exact: true });
    await manage.waitFor();
    assert.equal(await page.getByRole('button', { name: /^(选择班级|导入课表|手动添加课程|添加课程)$/ }).count(), 0);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await context.unrouteAll({ behavior: 'wait' });
    await context.setOffline(true);
    await page.goto('about:blank');
    await page.goto(week, { waitUntil: 'domcontentloaded' });
    assert.equal(await page.evaluate(() => navigator.onLine), false);
    await manage.click();
    const sheet = page.getByRole('dialog').last();
    for (const action of ['lessons', 'add', 'custom']) await sheet.locator('[data-action="' + action + '"]').click();
    const name = '本地课表验收';
    await sheet.getByLabel('课程名称').fill(name);
    await sheet.getByRole('button', { name: '添加课程', exact: true }).click();
    await page.getByText(name).first().waitFor();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText(name).first().waitFor();
    await page.locator('[data-me]:visible').first().click();
    await sheet.getByRole('button', { name: /^日程管理/ }).click();
    await sheet.getByRole('button', { name: /^导出到日历/ }).click();
    const file = page.waitForEvent('download');
    await sheet.getByRole('button', { name: '下载', exact: true }).click();
    const exported = await file;
    const calendar = await readFile(await exported.path(), 'utf8');
    assert(calendar.includes('BEGIN:VEVENT') && calendar.replace(/\r\n /g, '').includes(name));
    await exported.delete();
    assert.deepEqual(errors, []);
    await closeWebContext(context);
    active = null;
    log('offline: install during campus outage, add a lesson without a class, reopen and export a real calendar');
}

async function openingSemester() {
    const context = await webContext({ locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });
    const page = await context.newPage();
    active = page;
    try {
        const version = release.version + '-next';
        const next = { ...campusPointer(release), version, base: '/data/' + version };
        const stale = [];
        await context.route(dataOrigin.origin + '/**', async route => {
            const { pathname } = new URL(route.request().url());
            const headers = { 'access-control-allow-origin': '*' };
            if (pathname === CAMPUS_POINTER_V5_PATH) return route.fulfill({ headers, json: next });
            if (pathname.startsWith(release.base + '/')) stale.push(pathname);
            if (!pathname.startsWith(next.base + '/')) return route.fulfill({ headers, status: 404 });
            // The pointer is preloaded but a new school year takes several round trips.
            if (pathname.endsWith('/calendar.json')) await new Promise(resolve => setTimeout(resolve, 650));
            return route.fulfill({ headers, path: join(root, 'public', release.base, pathname.slice(next.base.length)) });
        });
        await page.addInitScript(() => { localStorage.studev_prefs = JSON.stringify({ class: 'B240402' }); });
        await page.goto(new URL('/?scale=week&t=' + schoolTerms[1].start, origin).href, { waitUntil: 'domcontentloaded' });
        await page.getByText(/编译原理/).first().waitFor();
        assert.deepEqual(stale, []);
        log('semester: a slow calendar never starts classes against a superseded release');
    } finally {
        await closeWebContext(context);
        active = null;
    }
}

/** Only an explicit save creates a personal task. The recommendation date describes its source. */
async function importLab(page, lab, open = true) {
    if (open) {
        await page.locator('[data-me]:visible').first().click();
        await page.getByRole('dialog').getByRole('button', { name: /^日程管理/ }).click();
        await heading(page, '日程管理');
        await page.getByRole('button', { name: '导入实验表', exact: true }).click();
        await heading(page, '实验安排');
    }
    const sheet = page.getByRole('dialog');
    await sheet.getByText('复制提示词', { exact: true }).waitFor();
    assert.equal(await sheet.locator('.lab-course').count(), 0);
    const { course, project, date, periods, location, teachers } = lab;
    const rows = [{ course: course.name, project, date, periods, location, teachers }];
    const read = () => page.evaluate(term => JSON.parse(localStorage.getItem('studev_personal:guest:' + term) ?? '{}').plan?.labs, release.labs);
    await sheet.getByRole('textbox', { name: '实验表 JSON' }).fill(JSON.stringify({ term: release.labs, rows, issues: [] }));
    await sheet.getByText('预览实验表', { exact: true }).click();
    await sheet.getByText('核对实验安排', { exact: true }).waitFor();
    assert.equal(await read(), undefined);
    await sheet.getByText('确认导入', { exact: true }).click();
    await sheet.locator('.lab-course').first().waitFor();
    const imported = await read();
    assert.equal(imported.rows.length, 1);
    if (open) await closeSheet(page);
    return imported.rows[0];
}

async function taskSuggestions() {
    const context = await webContext({ viewport: { width: 390, height: 844 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });
    const page = await context.newPage();
    active = page;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const lab = lastLab;
    const prior = { id: 'old', title: '集中实践性环节实验报告', due: { date: '2026-12-14' }, done: '2026-12-14T02:25:00.000Z', modified: '2026-12-14T02:25:00.000Z' };
    const saved = () => page.evaluate(() => JSON.parse(localStorage.studev_tasks));
    try {
        await page.clock.setFixedTime(new Date(lab.date + 'T08:00:00+08:00'));
        await page.addInitScript(({ klass, prior }) => {
            localStorage.studev_prefs ??= JSON.stringify({ class: klass });
            localStorage.studev_tasks ??= JSON.stringify([prior]);
        }, { klass: person.id, prior });
        await page.goto(new URL('/?scale=list', origin).href);
        const acceptedLab = await importLab(page, lab);
        const ideas = page.locator('.task-ideas');
        const outline = ideas.locator('summary');
        const rows = ideas.locator('.linen-row');
        const exam = rows.filter({ hasText: /复习.+考试/ }).first();
        const report = rows.filter({ hasText: lab.project }).first();
        await outline.waitFor();
        const draft = page.getByRole('textbox', { name: scheduleCopy.addTodo, exact: true });
        await draft.fill('还书');
        await inputFocus(draft);
        await page.keyboard.press('Tab');
        await inputFocus(page.locator('.tadd').getByRole('button', { name: '添加', exact: true }));
        await page.keyboard.press('Shift+Tab');
        await inputFocus(draft);
        await draft.fill('');
        assert.equal(await ideas.getAttribute('open'), null);
        assert.equal(await page.locator('.tgroup:not(.done)').count(), 0);
        assert.deepEqual(await saved(), [prior]);
        await outline.click();
        await report.waitFor();
        await exam.waitFor();
        assert.match(await report.locator('small').innerText(), /实验$/);
        assert.doesNotMatch(await ideas.innerText(), /截止|逾期/);
        const add = report.getByRole('button', { name: '添加到待办' });
        const dialog = page.getByRole('dialog', { name: '添加到待办' });
        await page.screenshot({ path: join(output, 'phone-task-suggestions.png') });
        await add.click();
        await dialog.getByText(/暂不设置截止日期/).waitFor();
        await dialog.getByRole('button', { name: '取消' }).click();
        await dialog.waitFor({ state: 'detached' });
        assert.deepEqual(await saved(), [prior]);
        assert.deepEqual((await prefs(page)).hints?.setAside ?? [], []);
        // Refuse the first confirmed write. A retry must create the only saved task.
        await page.evaluate(() => {
            const original = Storage.prototype.setItem;
            Storage.prototype.setItem = function (key, value) {
                if (key !== 'studev_tasks') return original.call(this, key, value);
                Storage.prototype.setItem = original;
                throw new DOMException('quota', 'QuotaExceededError');
            };
        });
        await add.click();
        await dialog.getByRole('button', { name: '保存' }).click();
        await ideas.getByRole('alert').filter({ hasText: '待办未保存' }).waitFor();
        await report.waitFor();
        assert.deepEqual(await saved(), [prior]);
        assert.deepEqual((await prefs(page)).hints?.setAside ?? [], []);
        const ignored = await exam.locator('.linen-summary > span').textContent();
        await exam.getByRole('button', { name: '忽略' }).click();
        await ideas.getByText(ignored, { exact: true }).waitFor({ state: 'hidden' });
        assert.deepEqual(await saved(), [prior]);
        assert.equal((await prefs(page)).hints.setAside.length, 1);
        const title = await report.locator('.linen-summary > span').textContent();
        await add.click();
        await dialog.getByRole('button', { name: '保存' }).click();
        await page.locator('.tgroup.someday .tmain').getByText(title).waitFor();
        await page.reload();
        await page.locator('.tgroup.someday .tmain').getByText(title).waitFor();
        const records = await saved();
        assert.deepEqual(records.filter(item => item.id === prior.id), [prior]);
        assert.equal(records.length, 2);
        const entry = records.find(item => item.id !== prior.id);
        assert.equal(entry.title, title);
        assert(entry.course);
        assert((await prefs(page)).hints.setAside.includes('lab:' + acceptedLab.id));
        for (const field of ['due', 'date', 'eventDate', 'start', 'end', 'remind']) assert(!Object.hasOwn(entry, field), field);
        if (!(await ideas.evaluate(node => node.open))) await outline.click();
        await exam.waitFor();
        assert.equal(await rows.filter({ hasText: title }).count(), 0);
        assert.equal(await rows.filter({ hasText: ignored }).count(), 0);
        assert.deepEqual(errors, []);
        log('Lab and revision suggestions stay separate from saved tasks and deadlines, including after reload');
    } finally { await closeWebContext(context); }
}

/** A saved report can have both a work session and a later deadline. Both need to be legible. */
async function taskRows() {
    const context = await webContext({ viewport: { width: 320, height: 844 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });
    const page = await context.newPage();
    active = page;
    const date = lastLab.date;
    const modified = date + 'T00:00:00.000Z';
    const task = {
        id: 'report', title: lastLab.project + '实验报告', course: lastLab.course.code,
        note: '补充截图', modified, date, start: 1330, end: 1340, due: { date, time: 1350, remind: [30] },
    };
    const step = { id: 'step', title: '核对数据', parent: task.id, modified };
    try {
        await page.clock.setFixedTime(new Date(modified));
        await page.addInitScript(({ klass, tasks }) => {
            localStorage.studev_prefs ??= JSON.stringify({ class: klass });
            localStorage.studev_tasks ??= JSON.stringify(tasks);
        }, { klass: person.id, tasks: [task, step] });
        for (const scale of ['list', 'day']) {
            await page.goto(new URL('/?scale=' + scale, origin).href);
            const row = page.locator('.trow-i').filter({ hasText: task.title });
            await row.waitFor();
            await page.evaluate(() => document.fonts.ready.then(() => true));
            assert.equal(await page.locator('.trow-i').count(), 1);
            assert.match(await row.innerText(), /22:30/);
            if (scale === 'list') {
                assert.match(await row.innerText(), /22:10–22:20/);
                assert.match(await row.innerText(), /0\/1/);
            }
            const clipped = await row.locator('.tmain, .tmain *').evaluateAll(nodes => nodes
                .filter(node => node.clientWidth && (node.scrollWidth > node.clientWidth + 1 || node.getBoundingClientRect().right > innerWidth + 1))
                .map(node => node.textContent));
            assert.deepEqual(clipped, []);
            await screenshot(page, 'phone-task-row-' + scale);
        }
        const tile = page.locator('.tl .task').filter({ hasText: task.title });
        assert((await tile.getAttribute('aria-label')).includes(task.title));
        assert(await tile.evaluate(node => node.scrollHeight <= node.clientHeight + 1));
        await tile.click();
        const title = page.getByRole('dialog').getByRole('textbox', { name: '待办', exact: true });
        await title.waitFor();
        assert.equal(await title.inputValue(), task.title);
        assert(await title.evaluate(node => node.scrollHeight <= node.clientHeight + 1));
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').first().waitFor({ state: 'hidden' });
        const due = page.locator('.dues .trow-i');
        await due.getByRole('button', { name: '完成', exact: true }).click();
        await due.getByRole('button', { name: '标为未完成', exact: true }).click();
        const records = await page.evaluate(() => JSON.parse(localStorage.studev_tasks));
        const saved = records.find(t => t.id === task.id);
        assert.deepEqual(saved.due, task.due);
        assert(!saved.done);
        assert.deepEqual(records.find(t => t.id === step.id), step);
        await page.goto(new URL('/?scale=day&t=2026-12-16', origin).href);
        const lecture = page.locator('.tl .t').filter({ hasText: '计算机组成原理' }).locator('.day-label');
        await lecture.waitFor();
        assert.equal(await page.locator('.tl .t.lab').count(), 0);
        await importLab(page, labs.find(l => l.date === '2026-12-16' && l.start === '08:50'));
        const lab = page.locator('.tl .t.lab').filter({ hasText: '08:50' });
        await lab.waitFor();
        assert.match(await lecture.innerText(), /08:00–09:35/);
        const labelBox = await lecture.boundingBox(), labBox = await lab.boundingBox();
        assert(labelBox.y + labelBox.height <= labBox.y, 'the earlier lecture stays readable above the lab');
        await screenshot(page, 'phone-day-overlap');
        log('Narrow task rows show title, scheduled time, deadline and steps without clipping');
    } finally { await closeWebContext(context); }
}

async function guideEditions() {
    const context = await webContext({ locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });
    const page = await context.newPage();
    active = page;
    const calendar = JSON.parse(await readFile(join(root, 'public', release.base, 'calendar.json'), 'utf8'));
    const start = schoolTerms.find(t => t.schedule?.teaching === release.teaching).start;
    const url = new URL('/?scale=exam&t=' + start, origin).href;
    const first = { ...guide, notices: { [release.teaching]: ['第一次说明'] }, exams: ['选择学期', '核对后导入'] };
    const editions = new Map();
    let version;
    function stage(value, help) {
        version = release.version + '-guide' + String(editions.size + 1).padStart(2, '0');
        editions.set(version, { ...calendar, guide: value, help });
    }
    const advice = page.locator('.exam-advice');
    const notice = advice.getByRole('button');
    try {
        await context.addInitScript(() => { localStorage.studev_prefs ??= JSON.stringify({ class: 'B240402' }); });
        await context.route(dataOrigin.origin + '/**', async route => {
            const pathname = new URL(route.request().url()).pathname;
            const headers = { 'access-control-allow-origin': '*' };
            if (pathname === CAMPUS_POINTER_V5_PATH) return version
                ? route.fulfill({ headers, json: { ...campusPointer(release), version, base: '/data/' + version } })
                : route.fulfill({ headers, status: 503 });
            const id = pathname.split('/')[2];
            const base = '/data/' + id;
            if (!editions.has(id) || !pathname.startsWith(base + '/')) return route.fallback();
            if (pathname === base + '/calendar.json') return route.fulfill({ headers, json: editions.get(id) });
            return route.fulfill({ headers, path: join(root, 'public', release.base, pathname.slice(base.length)) });
        });
        async function publish(value, help = calendar.help) {
            stage(value, help);
            await page.goto(url, { waitUntil: 'domcontentloaded' });
            await advice.waitFor();
        }
        await publish(first);
        await advice.getByText('第一次说明').waitFor();
        await notice.click();
        await publish({ ...first, check: '核对提醒已更新' });
        await advice.getByText('核对提醒已更新').waitFor();
        assert.equal(await notice.getAttribute('aria-expanded'), 'false');
        await publish({ ...first, notices: { [release.teaching]: ['新版说明'] } });
        await advice.getByText('新版说明').waitFor();
        await page.getByRole('button', { name: '导入个人考表' }).click();
        assert.deepEqual(await page.locator('.import-guide li').allTextContents(), first.exams);
        await closeSheet(page);
        await publish({ ...first, registrar: { ...first.registrar, url: 'file:///untrusted' } });
        await advice.getByText('新版说明').waitFor();
        // Hold the older calendar while another tab receives a newer edition.
        const older = await context.newPage();
        const waiting = Promise.withResolvers();
        const resume = Promise.withResolvers();
        await older.route('**/calendar.json', async route => {
            waiting.resolve();
            await resume.promise;
            await route.fallback();
        });
        stage(first, calendar.help);
        await older.goto(url, { waitUntil: 'commit' });
        assert.equal(await Promise.race([waiting.promise.then(() => true), older.waitForTimeout(6000)]), true);
        const withdrawn = { ...first, notices: {} };
        try { await publish(withdrawn); } finally { resume.resolve(); }
        await older.locator('.exam-advice[data-notice="false"]').waitFor();
        await older.close();
        await advice.getByText(first.check).waitFor();
        assert.equal(await notice.count(), 0);
        assert.equal(await advice.getByRole('heading').count(), 0);
        assert.equal(await advice.getAttribute('data-notice'), 'false');
        assert.equal(await advice.getByRole('link').count(), 2);
        assert.equal((await advice.innerText()).includes('新版说明'), false);
        const prompt = page.locator('.exam-scope small');
        await page.evaluate(() => { localStorage.studev_prefs = '{}'; });
        const changed = '请按个人考表核对考场。';
        await publish(withdrawn, { examStartLocal: changed });
        assert.equal(await prompt.innerText(), changed);
        await publish(first, { examStartLocal: ' ' });
        assert.equal(await prompt.innerText(), changed);
        assert.equal(await advice.getAttribute('data-notice'), 'false');
        stage(withdrawn);
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await advice.waitFor();
        assert.equal(await prompt.count(), 0);
        // A valid cached calendar without optional help, as written by 6.0.1.
        await page.evaluate(key => {
            const copy = JSON.parse(localStorage.getItem(key));
            delete copy.year.help;
            localStorage.setItem(key, JSON.stringify(copy));
        }, V5_BROWSER_RELEASE_CACHE);
        version = null;
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await advice.waitFor();
        assert.equal(await advice.getAttribute('data-notice'), 'false');
        assert.equal(await prompt.count(), 0);
        log('Guide and help edits, bad editions, withdrawal racing another tab, and cached withdrawal during data outage');
    } finally {
        await closeWebContext(context);
        active = null;
    }
}

async function firstOfflineSemester() {
    const context = await webContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
    const page = await context.newPage();
    active = page;
    try {
        await page.addInitScript(() => {
            if (!localStorage.studev_prefs) localStorage.studev_prefs = JSON.stringify({ class: 'B240402' });
        });
        await page.goto(new URL('/?scale=week&t=2026-12-16', origin).href, { waitUntil: 'domcontentloaded' });
        await page.getByText('计算机组成原理', { exact: true }).first().waitFor();
        const ready = await page.evaluate(async cacheName => {
            const cache = await caches.open(cacheName);
            const until = Date.now() + 75_000;
            while (Date.now() < until) {
                const saved = await cache.match('/__studev_offline_ready__');
                if (saved) return saved.json();
                await new Promise(resolve => setTimeout(resolve, 500));
            }
        }, V5_DATA_CACHE);
        assert(ready && !ready.all, 'the first download saved the essential catalogues');
        await context.unrouteAll({ behavior: 'wait' });
        await context.setOffline(true);
        await page.getByRole('button', { name: /^切换学期/ }).click();
        await page.getByRole('option', { name: /第二学期/ }).click();
        await page.getByText('第 1 周', { exact: true }).first().waitFor();
        await page.getByText(/编译原理/).first().waitFor();
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.getByText(/编译原理/).first().waitFor();
        log('offline: first visit to spring and reload using the saved semester catalogue');
    } finally {
        await closeWebContext(context);
        active = null;
    }
}

async function reviewedSitting() {
    // A registrar export made before a move. Use an actual single-session course
    // with multiple exam rooms, without storing a student's document or identity.
    const groups = Map.groupBy(examCatalogue.filter(e => e.course.code && e.location && e.campus), e => e.course.code);
    const candidates = [...groups.values()].filter(rows => rows.length > 1
        && new Set(rows.map(e => [e.date, e.start, e.end].join())).size === 1
        && new Set(rows.map(e => [e.campus, e.location].join())).size === rows.length);
    const rooms = candidates.sort((a, b) => b.length - a.length)[0];
    assert(rooms, 'the published exams include a multi-room course');
    const exam = rooms[0], [start, end, semester] = release.exams.split('-');
    const date = new Date(Date.parse(exam.date) - 86400000).toISOString().slice(0, 10);
    const file = Buffer.from('学年\t学期\t课程代码\t课程名称\t考试校区\t考试地点\t考试时间\r\n' +
        [start + '-' + end, semester, exam.course.code, exam.course.name, exam.campus, exam.location,
            date + '(' + exam.start + '-' + exam.end + ')'].join('\t') + '\r\n');
    const context = await webContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark',
        locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });
    const page = await context.newPage();
    active = page;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const decide = async name => {
        const dialog = page.locator('.linen-panel');
        await dialog.getByRole('button', { name, exact: true }).click();
        await dialog.waitFor({ state: 'detached' });
    };
    await context.route(new URL(CAMPUS_POINTER_V5_PATH, dataOrigin).href, route =>
        route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: campusPointer(release) }));
    await page.goto(new URL('/?scale=exam', origin).href);
    const click = name => page.getByRole('button', { name, exact: true }).first().click();
    const choose = () => page.locator('input[type=file]').last().setInputFiles({
        name: '考试信息.txt', mimeType: 'text/plain', buffer: file,
    });
    const stored = () => page.evaluate(term =>
        JSON.parse(localStorage.getItem('studev_personal:guest:' + term) ?? 'null')?.plan?.exams?.rows, release.exams);
    await click('导入个人考表');
    await choose();
    const review = page.locator('.exam-review');
    await review.waitFor();
    assert.equal(await review.locator('.room-options button:visible').count(), 0);
    assert((await review.innerText()).includes(rooms.length + ' 个考场'));
    assert((await review.boundingBox()).height < 520);
    await click(scheduleCopy.reviewChoose);
    await page.locator('.linen-panel').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.linen-panel').waitFor({ state: 'detached' });
    await review.waitFor();
    assert.equal(await stored(), undefined);
    await click(scheduleCopy.reviewChoose);
    await decide('确认安排');
    await page.locator('.review-saved').waitFor();
    assert.equal(await stored(), undefined);
    await click('取消');
    await choose();
    await review.waitFor();
    assert.equal(await stored(), undefined);
    await click('确认导入个人考表');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await review.waitFor();
    const past = page.locator('.xhist:not(.xskipped) summary');
    if (await past.count()) await past.click();
    await page.locator('.xlist button.xitem, .xlist button.xrow').first().click();
    await click('不参加这场考试');
    await decide('不参加');
    await page.locator('.xskipped summary').waitFor();
    assert.equal(await review.count(), 0);
    await page.reload();
    await page.locator('.xskipped summary').waitFor();
    assert.equal(await review.count(), 0);
    const catalogue = url => url.pathname.endsWith('/exams/' + release.exams + '/exams.json');
    const later = new Date(Date.parse(exam.date) + 86400000).toISOString().slice(0, 10);
    await context.route(catalogue, route => route.fulfill({ headers: { 'access-control-allow-origin': '*' },
        json: examCatalogue.map(e => e.course.code === exam.course.code ? { ...e, date: later } : e) }));
    await page.reload();
    await page.getByText(scheduleCopy.reviewSkipped).waitFor();
    assert.equal(await page.locator('.xskipped').count(), 1);
    assert.equal(await page.getByRole('button', { name: scheduleCopy.reviewChoose }).count(), 0);
    await click(scheduleCopy.reviewDecline);
    await review.waitFor({ state: 'detached' });
    await page.reload();
    await page.locator('.xskipped summary').click();
    assert.equal(await review.count(), 0);
    await context.unroute(catalogue);
    await page.locator('.xskipped .xrow button').first().click();
    await review.waitFor();
    await page.reload();
    await click(scheduleCopy.reviewChoose);
    await decide('确认安排');
    await page.locator('.review-saved').waitFor();
    const rows = await stored();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].date, date);
    assert.equal(rows[0].confirmation.slot.date, exam.date);
    await page.reload();
    await page.locator('.review-saved summary').click();
    await click(scheduleCopy.reviewUndo);
    await decide('撤销核对');
    await review.waitFor();
    await click(scheduleCopy.reviewKeep);
    await decide('确认安排');
    await page.locator('.review-saved').waitFor();
    assert.equal((await stored())[0].confirmation.slot.date, date);
    assert.deepEqual(errors, []);
    await closeWebContext(context);
    active = null;
    log('exam review: cancel, decline, notice after rescheduling, restore, apply and undo');
}

async function manualExamWithUpdate() {
    const context = await webContext({ viewport: { width: 390, height: 720 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });
    const page = await context.newPage();
    active = page;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const pointer = campusPointer(release);
    const path = new URL(CAMPUS_POINTER_V5_PATH, dataOrigin).href;
    const term = JSON.parse(await readFile(join(root, 'public', release.base, 'teaching', release.teaching, 'term.json'), 'utf8'));
    let latest = pointer;
    await context.route(dataOrigin.origin + '/**', route => {
        const url = new URL(route.request().url());
        const headers = { 'access-control-allow-origin': '*' };
        if (url.href === path) return route.fulfill({ headers, json: latest });
        const clock = url.pathname.match(/\/(calendar\.json|teaching\/\d{4}-\d{4}-[12]\/(?:term|periods)\.json)$/);
        if (clock) return route.fulfill({ headers, path: join(root, 'public', release.base, clock[1]) });
        return route.fulfill({ status: 503, headers });
    });
    await page.goto(new URL('/?scale=exam&t=' + term.weeks[0].start, origin).href, { waitUntil: 'domcontentloaded' });
    const button = name => page.getByRole('button', { name, exact: true }).first();
    await button('导入个人考表').waitFor();
    assert.equal(await button(scheduleCopy.addExam).count(), 0);
    await button('导入个人考表').click();
    await button(scheduleCopy.addExam).click();
    const sheet = page.getByRole('dialog').last();
    const title = '手动考试验收';
    const field = (key, value) => sheet.locator('input[name="' + key + '"]').fill(value);
    await field('name', title);
    await field('date', term.weeks[0].start);
    await field('start', '09:00');
    await field('end', '08:00');
    const notice = page.locator('[data-pwa-update]');
    async function check() {
        const response = page.waitForResponse(path);
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await (await response).finished();
    }
    await check();
    await button(scheduleCopy.examSave).click();
    await page.getByText(/结束时间需要晚于/).first().waitFor();
    assert.equal(await notice.getAttribute('hidden') !== null, true, 'the same version with absolute URLs is still the same version');
    const version = pointer.version + '-next';
    latest = { ...pointer, version, base: '/data/' + version };
    await check();
    await page.locator('[data-pwa-update]:not([hidden])').waitFor({ state: 'attached' });
    assert(!await notice.isVisible(), 'an update must not cover the editor');
    await field('end', '10:30');
    await button(scheduleCopy.examSave).click();
    await sheet.waitFor({ state: 'detached' });
    await notice.waitFor();
    const bar = await page.locator('.site-nav').boundingBox();
    const info = await notice.boundingBox();
    assert(bar && info && info.y + info.height <= bar.y, 'the notice must leave phone navigation available');
    await button('稍后更新').click();
    await page.locator('.xlist button').filter({ hasText: title }).first().waitFor({ state: 'attached' });
    const past = page.locator('details.xhist:not([open]) > summary').filter({ hasText: scheduleCopy.examEnded });
    if (await past.isVisible()) await past.click();
    await page.locator('.xlist button:visible').filter({ hasText: title }).first().waitFor();
    await page.locator('.xlist button:visible').filter({ hasText: scheduleCopy.examPlacePending }).first().waitFor();
    await button('管理个人考表').click();
    await sheet.getByRole('button', { name: new RegExp(title) }).click();
    await field('location', 'A101');
    await button(scheduleCopy.examSave).click();
    await sheet.waitFor({ state: 'detached' });
    const editedExam = page.locator('.xlist button').filter({ hasText: /09:00–10:30 · A101/ }).first();
    await editedExam.waitFor({ state: 'attached' });
    if (await past.isVisible()) await past.click();
    await editedExam.waitFor();
    await button('管理个人考表').click();
    await sheet.getByRole('button', { name: new RegExp(title) }).click();
    await button(scheduleCopy.removeExam).click();
    const decision = page.locator('.linen-panel');
    await decision.getByRole('button', { name: '取消', exact: true }).click();
    await sheet.getByRole('button', { name: scheduleCopy.removeExam, exact: true }).click();
    await decision.getByRole('button', { name: '删除', exact: true }).click();
    await sheet.waitFor({ state: 'detached' });
    await button('导入个人考表').waitFor();
    assert.deepEqual(errors, []);
    await closeWebContext(context);
    active = null;
    log('manual exam: correct a time, defer an update, save, edit and remove with neither class nor campus feed');
}

async function appearanceNavigation(page) {
    for (const name of ['深色', '跟随系统', '浅色']) {
        const action = page.getByRole('button', { name: new RegExp('外观为' + name) });
        await action.focus();
        await page.keyboard.press('Enter');
    }
    await page.getByRole('button', { name: /外观为深色/ }).waitFor({ state: 'visible' });
}
async function shortScheduleLabels() {
    const context = await webContext({ viewport: { width: 1625, height: 858 }, colorScheme: 'dark', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });
    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    await page.clock.setFixedTime(new Date('2026-12-17T10:35:00+08:00'));
    await page.addInitScript(() => {
        localStorage.studev_prefs = JSON.stringify({
            class: 'B240402', run: {
                '2026-2027-1': { on: true, days: ['2026-12-17', '2026-12-18'], adjust: 0 },
                '2026-2027-2': { on: true, days: ['2027-02-22', '2027-02-23', '2027-02-24', '2027-02-25', '2027-02-26'], adjust: 0 },
            },
        });
    });
    try {
        await goto(page, '/?scale=week&t=2026-12-17');
        await page.locator('.wk .t.run').first().waitFor();
        for (const [width, height] of [[1625, 858], [390, 844], [320, 568]]) {
            await page.setViewportSize({ width, height });
            await page.evaluate(() => document.fonts.ready);
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            const result = await page.evaluate(() => {
                const rect = selector => document.querySelector(selector).getBoundingClientRect();
                const center = box => box.left + box.width / 2;
                const baseline = selector => {
                    const probe = document.createElement('i');
                    probe.style.cssText = 'display:inline-block;vertical-align:baseline;width:0;height:0;overflow:hidden';
                    document.querySelector(selector).append(probe);
                    const y = probe.getBoundingClientRect().top;
                    probe.remove();
                    return y;
                };
                const runs = [...document.querySelectorAll('.wk .t.run')];
                return {
                    overflow: document.documentElement.scrollWidth - innerWidth,
                    centers: center(rect('.linen-header .linen-actions button')) - center(rect('.time-nav')),
                    baselines: ['.linen-heading h1', '.linen-subtitle', '.linen-scope .linen-text-picker>span:last-of-type'].map(baseline),
                    rows: runs.map(button => {
                        const box = button.getBoundingClientRect();
                        const label = button.querySelector('strong')?.getBoundingClientRect();
                        return { named: button.ariaLabel?.includes('早锻炼'), text: !!label, clear: box.bottom <= rect('.wk .ax>span').top + 1 &&
                            (label ? box.top <= label.top && box.bottom >= label.bottom : !!button.querySelector('.linen-brief')) };
                    }),
                };
            });
            assert(result.overflow <= 0);
            if (width >= 1000) {
                assert(Math.abs(result.centers) <= 1);
                assert(Math.max(...result.baselines) - Math.min(...result.baselines) <= 1);
            }
            assert.equal(result.rows.length, 2);
            assert(result.rows.every(row => row.named && row.clear && (row.text || width === 320)), JSON.stringify(result));
            await screenshot(page, 'week-short-' + width);
        }
        // A split window needs room for the clock and a separate deadline row.
        await page.evaluate(() => {
            localStorage.studev_tasks = JSON.stringify([{
                id: 'report', title: '实验报告', due: { date: '2026-12-17' }, modified: '2026-12-17T02:00:00Z',
            }]);
        });
        await goto(page, '/?scale=week&t=2026-12-17');
        await page.locator('.wk[data-due] .week-controls time').waitFor();
        for (const [width, height] of [[280, 400], [360, 400], [844, 390], [1280, 460]]) {
            await page.setViewportSize({ width, height });
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            const layout = await page.evaluate(() => {
                const rect = selector => document.querySelector(selector).getBoundingClientRect();
                const clock = document.querySelector('.week-controls time');
                const time = clock.getBoundingClientRect();
                const due = rect('.wk .due-k');
                return {
                    fits: document.documentElement.scrollWidth <= innerWidth,
                    navigation: rect('.time-nav').bottom <= rect('.wk').top,
                    clock: clock.textContent === '10:35' && time.height >= parseFloat(getComputedStyle(clock).lineHeight) - 0.5 &&
                        rect('.wk .layer-action').bottom <= time.top && time.bottom <= due.top,
                    aligned: [...document.querySelectorAll('.wk .week-date')].every(day =>
                        Math.abs(day.getBoundingClientRect().bottom - due.top) <= 0.5),
                    periods: [...document.querySelectorAll('.wk .ax>span')].every(period =>
                        period.getBoundingClientRect().height >= parseFloat(getComputedStyle(period).lineHeight) - 0.5),
                };
            });
            assert(Object.values(layout).every(Boolean), JSON.stringify({ width, height, layout }));
            await screenshot(page, 'week-split-' + width);
        }
        // Only Monday and Thursday have a first period. The other columns must
        // reserve the same gap, even when the due-date row reduces the height.
        await page.addInitScript(() => {
            if (location.search.includes('scale=week')) localStorage.studev_tasks = JSON.stringify([{
                id: 'report', title: '实验报告', due: { date: '2027-02-22' }, modified: '2027-02-20T02:30:00Z',
            }]);
        });
        await goto(page, '/?scale=week&t=2027-02-25');
        await page.locator('.wk[data-due] .t.run').first().waitFor();
        for (const [width, height] of [[1280, 720], [390, 844], [360, 740], [320, 568]]) {
            await page.setViewportSize({ width, height });
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            const row = await page.evaluate(() => {
                const first = document.querySelector('.wk .ax>span').getBoundingClientRect().top;
                return [...document.querySelectorAll('.wk .t.run')].map(button => {
                    const text = button.querySelector('strong');
                    const mark = (text ?? button.querySelector('.linen-brief')).getBoundingClientRect();
                    const column = button.parentElement.getBoundingClientRect();
                    const x = mark.left + mark.width / 2, y = mark.top + mark.height / 2;
                    return {
                        y, dx: x - (column.left + column.width / 2), label: text?.innerText ?? '',
                        inside: button.getBoundingClientRect().bottom <= first + 0.5 && mark.top >= column.top,
                        clickable: button.contains(document.elementFromPoint(x, y)),
                    };
                });
            });
            assert.equal(row.length, 5);
            assert(row.every(item => Math.abs(item.y - row[0].y) <= 0.5 && Math.abs(item.dx) <= 0.5 &&
                item.inside && item.clickable && item.label === (width === 320 ? '' : '早锻炼')), JSON.stringify({ width, row }));
            await screenshot(page, 'week-alignment-' + width);
        }
        await page.addInitScript(() => {
            localStorage.studev_tasks = JSON.stringify([450, 510, 526].map((start, index) => ({
                id: 'brief-' + index, title: '短待办' + index, start, end: start + 15,
                date: '2027-03-07', modified: '2026-12-15T02:30:00Z',
            })));
        });
        await goto(page, '/?scale=day&t=2027-03-07');
        const task = page.getByRole('button', { name: /短待办1/ }).first();
        await task.waitFor();
        const box = await task.boundingBox();
        const link = await page.locator('.gapbtn').first().boundingBox();
        assert(link && box && link.y + link.height <= box.y, 'a short task must not cover the room link in the preceding gap');
        await screenshot(page, 'day-short-gap');
    } finally {
        await closeWebContext(context);
    }
}

async function timetableNavigation(page, name) {
    await goto(page, '/?scale=week&t=2026-12-15');
    const dates = page.getByRole('button', { name: /查看当天$/ });
    await dates.first().waitFor();
    assert(await dates.count() >= 5);
    const week = await page.getByRole('region', { name: '周课表' }).boundingBox();
    const available = page.viewportSize();
    assert(week && week.x >= 0 && week.x + week.width <= available.width && week.y + week.height <= available.height);
    await screenshot(page, name + '-week');
    await page.getByRole('button', { name: '日程图层' }).click();
    const labs = page.getByRole('checkbox', { name: '实验' });
    await labs.uncheck();
    await page.getByRole('button', { name: '课程上移' }).click();
    await page.getByRole('button', { name: '恢复默认顺序' }).click();
    await labs.check();
    await page.keyboard.press('Escape');
    await labs.waitFor({ state: 'hidden' });
    await dates.nth(2).click();
    await page.waitForURL(/scale=day/);
    await page.goBack();
    await dates.first().waitFor();
    await goto(page, '/?scale=term&mode=exam');
    const views = page.getByRole('tablist', { name: '日程视图' }).getByRole('tab');
    const semester = page.getByRole('button', { name: /^切换学期/ });
    const terms = page.getByRole('listbox', { name: '切换学期' }).getByRole('option');
    await semester.click();
    await terms.nth(1).waitFor({ state: 'visible' });
    assert.deepEqual(await views.allTextContents(), ['天', '周', '学期', '考试', '待办']);
    assert.deepEqual((await terms.allTextContents()).map(text => text.replace('本学期', '')), ['第一学期', '第二学期']);
    await page.keyboard.press('Escape');
    assert.equal(await semester.getAttribute('aria-expanded'), 'false');
    const header = page.locator('.timetable-page .linen-header');
    assert.equal(await header.getByRole('button', { name: scheduleCopy.management, exact: true }).count(), 1);
    assert.equal(await header.getByText('添加课程').count(), 0);
    await header.getByRole('button', { name: scheduleCopy.management, exact: true }).click();
    const management = page.getByRole('dialog');
    await management.getByRole('button', { name: /^班级/ }).click();
    await heading(page, scheduleCopy.chooseClass);
    await page.keyboard.press('Escape');
    await management.getByRole('button', { name: /^课程/ }).click();
    await management.getByRole('button', { name: '添加课程', exact: true }).click();
    assert.equal(await management.getByRole('link', { name: '搜索全校课程' }).getAttribute('href'), '/search/?scope=academic&source=courses&within=term/' + release.teaching);
    await management.getByRole('button', { name: '手动添加课程' }).waitFor();
    await closeSheet(page);
    assert.equal(await page.locator('.xlist').count(), 0, 'the old term mode does not open exams');
    for (const term of ['第一学期', '第二学期']) {
        await semester.click();
        await terms.filter({ hasText: term }).click();
        await semester.filter({ hasText: term }).waitFor();
        const selected = schoolTerms.find(t => t.number === (term === '第一学期' ? 1 : 2));
        const grid = page.locator('.term');
        await grid.locator('[data-date="' + selected.start + '"]').waitFor();
        assert.equal(await grid.locator('.th').count(), 7, 'weekdays occur once for the entire semester and vacation');
        const cells = await grid.evaluate(el => {
            const headings = Array.from(el.querySelectorAll('.th'), h => h.getBoundingClientRect().x);
            return Array.from(el.querySelectorAll('[data-date]'), node => {
                const date = node.dataset.date;
                const weekday = (new Date(date).getUTCDay() + 6) % 7;
                return { date, aligned: Math.abs(node.getBoundingClientRect().x - headings[weekday]) < 1,
                    leave: node.classList.contains('break'), opening: node.classList.contains('opening') };
            });
        });
        assert.equal(cells.length, new Set(cells.map(c => c.date)).size);
        assert(cells.every(c => c.aligned), 'every date has its weekday column, even when a vacation starts midweek');
        if (selected.break) {
            const { start, end } = selected.break;
            const dates = cells.filter(c => c.leave).map(c => c.date);
            assert.deepEqual(dates, Array.from({ length: (Date.parse(end) - Date.parse(start)) / 86400000 + 1 },
                (_, i) => new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10)));
            const following = schoolTerms.find(t => Date.parse(t.start) === Date.parse(end) + 86400000);
            assert.equal(cells.find(c => c.opening)?.date, following?.start);
        }
        const geometry = () => grid.locator('[data-date]').evaluateAll(nodes =>
            nodes.map(el => [el.dataset.date, el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight]));
        const reading = await geometry();
        await grid.getByRole('button', { name: '日程图层' }).waitFor();
        await page.getByRole('button', { name: '排早锻炼', exact: true }).click();
        await page.locator('.runpanel').waitFor();
        assert.deepEqual(await geometry(), reading, 'planning keeps all weekdays, dates and breaks in place');
        await page.getByRole('button', { name: '完成', exact: true }).click();
        await page.locator('.runpanel').waitFor({ state: 'hidden' });
        assert.deepEqual(await geometry(), reading, 'the same calendar is restored after editing');
        await screenshot(page, name + '-' + term);
    }
    const weekTab = views.getByText('周', { exact: true });
    await weekTab.click();
    await page.getByText('第 1 周', { exact: true }).first().waitFor();
    await page.getByText(/编译原理/).first().waitFor();
    await semester.filter({ hasText: '第二学期' }).waitFor();
    await screenshot(page, name + '-spring-week');
    await page.getByRole('button', { name: '今天', exact: true }).first().click();
    await semester.filter({ hasText: '第一学期' }).waitFor();
    await semester.press('ArrowDown');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.getByText('第 1 周', { exact: true }).first().waitFor();
    assert.equal(new URL(page.url()).searchParams.get('t'), schoolTerms[1].start);
    assert(await semester.evaluate(el => el.matches(':focus-visible')));
    await semester.press('ArrowDown');
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await semester.filter({ hasText: '第一学期' }).waitFor();
    assert(await semester.evaluate(el => el === document.activeElement));
    await semester.press('ArrowDown');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await semester.filter({ hasText: '第二学期' }).waitFor();
    await views.getByText('学期', { exact: true }).click();
    await semester.click();
    assert.equal(await terms.nth(1).getAttribute('aria-selected'), 'true');
    await terms.filter({ hasText: '第一学期' }).click();
    await page.getByRole('button', { name: /算法与数据结构设计/ }).click();
    const practice = page.getByRole('dialog');
    await practice.getByText('无固定课时').waitFor();
    await practice.getByRole('link', { name: '陈兴国 的课表' }).waitFor();
    await screenshot(page, name + '-practice-detail');
    await practice.getByRole('button', { name: '不上这门课' }).click();
    const hidden = page.locator('.tcard.practice details');
    await hidden.locator('summary').click();
    await hidden.getByRole('button', { name: /算法与数据结构设计/ }).click();
    await practice.getByRole('button', { name: '恢复这门课' }).click();
    await practice.waitFor({ state: 'hidden' });
    await page.locator('.term button.opening').first().click();
    await page.getByText(/编译原理/).first().waitFor();
    await semester.filter({ hasText: '第二学期' }).waitFor();
    await page.getByRole('button', { name: '今天', exact: true }).first().click();
    await semester.filter({ hasText: '第一学期' }).waitFor();
    await views.getByText('考试', { exact: true }).click();
    await page.locator('.xlist').waitFor({ state: 'visible' });
    await semester.click();
    assert.equal(await terms.count(), 2, 'the exam page uses the same two semester choices');
    assert.equal(await semester.count(), 1);
    assert.equal(await header.locator('select').count(), 0);
    assert.equal(await terms.first().getAttribute('aria-selected'), 'true');
    await page.keyboard.press('Escape');
    assert.equal(new URL(page.url()).searchParams.get('scale'), 'exam');
    log(name + ': five views, both real calendar terms, practice details, and the independent exam page');
}
async function examsHistory(page, name) {
    const before = await prefs(page);
    try {
        await goto(page, '/?scale=exam');
        const advice = page.locator('.exam-advice');
        const registrar = advice.getByRole('link', { name: guide.registrar.label });
        const bulletin = advice.getByRole('link', { name: guide.bulletin.label });
        assert.equal(await registrar.getAttribute('href'), guide.registrar.url);
        assert.equal(await bulletin.getAttribute('href'), guide.bulletin.url);
        assert.equal(await advice.getByRole('link').count(), 2);
        assert.equal(await page.getByRole('button', { name: scheduleCopy.addExam }).count(), 0);
        assert.equal(await advice.getByRole('button', { name: /核对.*[？?]/ }).count(), 0);
        const notice = guide.notices[release.exams];
        if (notice) {
            for (const line of notice) assert.ok((await advice.innerText()).includes(line));
            const disclosure = advice.getByRole('button', { name: guide.title });
            assert.equal(await disclosure.getAttribute('aria-expanded'), 'true');
            assert.equal(await disclosure.evaluate(el => getComputedStyle(el).borderStyle), 'none');
            await disclosure.click();
            assert.equal(await disclosure.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
            for (const line of notice) assert.equal((await advice.innerText()).includes(line), false);
            assert.ok((await advice.innerText()).includes(guide.check));
            assert.equal(await bulletin.isVisible(), true);
            assert.equal(await disclosure.getAttribute('aria-expanded'), 'false');
            await disclosure.press('Enter');
            assert.equal(await disclosure.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'), true);
            for (const line of notice) assert.ok((await advice.innerText()).includes(line));
        }
        const current = page.locator('.xversion.current');
        await current.locator('.xversion-head small').filter({ hasText: examImpact }).waitFor({ state: 'visible' });
        assert.equal(await current.locator('.xversion-head').getAttribute('aria-expanded'), 'false', 'history starts compact');
        assert.equal(await current.locator('.xversion-head').evaluate(el => getComputedStyle(el).borderStyle), 'none');
        await current.locator('.xversion-head').click();
        assert.equal(await current.locator('.xversion-head').getAttribute('aria-expanded'), 'true', 'the latest sources open on demand');
        const baseline = page.locator(`[data-exam-version="${examIndex.history.find(version => version.baseline).id}"]`);
        await baseline.locator('.xversion-head').click();
        assert((await baseline.innerText()).includes('首次记录'));
        assert.equal(await current.locator('.xversion-head').getAttribute('aria-expanded'), 'false', 'viewing the baseline closes the previous detail');
        assert.equal(await current.getByText('当前版本', { exact: true }).count(), 1, 'the current identity survives selection of history');
        assert.equal(await page.locator('.xversion-detail').count(), 1, 'only one version detail is open');
        await screenshot(page, `${name}-exam-unaffected-baseline`);
        const gaps = page.locator('.xgap button');
        const initialEditions = await page.locator('[data-exam-version]').count();
        if (await gaps.count()) {
            assert(initialEditions < examIndex.history.length, 'consecutive publications with no class record collapse');
            for (const toggle of await gaps.all()) await toggle.click();
            assert.deepEqual(await page.locator('[data-exam-version]').evaluateAll(rows => rows.map(row => row.dataset.examVersion)),
                examIndex.history.toReversed().map(row => row.id), 'all sources survive in publication order');
            for (const toggle of await gaps.all()) await toggle.click();
            assert.equal(await page.locator('[data-exam-version]').count(), initialEditions);
        }

        const schedule = JSON.parse(await readFile(join(root, `public/data/${release.version}/teaching/${release.teaching}/classes/${affectedExam.class}.json`), 'utf8'));
        // Hiding every lecture must not hide public changes for the selected class.
        await page.evaluate(({ before, klass, term, hidden }) => localStorage.setItem('studev_prefs', JSON.stringify({ ...before, class: klass, timetable: { ...before.timetable, [term]: { added: [], hidden, custom: [], names: {} } } })), {
            before, klass: affectedExam.class, term: release.teaching, hidden: [...new Set(schedule.meetings.map(meeting => meeting.teaching_class.id))],
        });
        await goto(page, '/?scale=exam');
        const version = page.locator(`[data-exam-version="${affectedExam.version}"]`);
        await version.locator('.xversion-head').click();
        await version.locator('.xchange').filter({ hasText: affectedExam.course.name }).waitFor({ state: 'visible' });
        const change = version.locator('.xchange').filter({ hasText: affectedExam.course.name });
        if (affectedExam.change === 'changed') assert((await change.innerText()).includes('→'), 'the real changed course has before/after values');
        const files = examIndex.history.find(item => item.id === affectedExam.version).files;
        assert.equal(await version.getByRole('link', { name: /^官方公告：/ }).count(), new Set(files.map(file => file.notice)).size, 'one announcement link per actual official page');
        for (const file of files) {
            const row = version.locator('[data-exam-file]').filter({ hasText: file.file.replace(/^\d{4}-\d{2}-\d{2}-/, '') });
            assert.equal(await row.getByRole('link', { name: /^官方附件：/ }).getAttribute('href'), file.url);
            assert.equal(await row.locator('xpath=ancestor::*[contains(@class,"xsource-group")]').getByRole('link', { name: /^官方公告：/ }).getAttribute('href'), file.notice);
        }
        assert.equal(await page.locator('.xtrust details').count(), 0, 'files and changes do not hide behind another layer');
        await screenshot(page, `${name}-exam-affected-sources`);
        log(`${name}: real exam baseline, current class impact, before/after history despite hidden lectures and official sources`);
    } finally {
        await page.evaluate(value => localStorage.setItem('studev_prefs', JSON.stringify(value)), before);
        await goto(page, '/');
    }
}
async function searchNavigation(page, name) {
    for (const [source, query, kind, expected] of [
        ['classes', 'B240402', 'class', 'B240402'],
        ['teachers', navigationMeeting.teachers[0].name, 'teacher', navigationMeeting.teachers[0].name],
    ]) {
        await goto(page, '/search/?' + new URLSearchParams({ q: query, scope: 'academic', source }));
        await page.locator(`a.hit.entity[href*="who=${kind}:"]`).first().click();
        await page.waitForURL(url => url.searchParams.get('who') === `${kind}:${expected}`);
        if (kind === 'class' && schoolTerms[1]?.schedule?.exams === false) {
            await page.getByRole('tab', { name: '考试', exact: true }).click();
            await page.getByRole('button', { name: /^切换学期/ }).click();
            await page.getByRole('option', { name: /第二学期/ }).click();
            await page.getByText(scheduleCopy.examUnpublished, { exact: true }).waitFor();
            assert.equal(await page.locator('.xtrust').count(), 0);
        }
        await page.locator('.sd.timetable-page').waitFor({ state: 'visible' });
    }
    await goto(page, '/search/?' + new URLSearchParams({ q: navigationMeeting.course.code, scope: 'academic', source: 'courses' }));
    await page.locator('button.hit.entity').first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('link', { name: '这门课的全部时段' }).click();
    await page.waitForURL(url => url.searchParams.get('who')?.startsWith('course:'));
    const course = navigationExam.course.name.replace(/[（(].*?[)）]/g, '').trim();
    await goto(page, '/search/?' + new URLSearchParams({ q: `${course} 考试 ${navigationExam.date}`, scope: 'academic', source: 'exams' }));
    await page.locator('a.hit.entity').first().click();
    await page.waitForURL(url => url.searchParams.get('who') === `course:${course}` && url.searchParams.get('t') === navigationExam.date && url.searchParams.get('scale') === 'day');
    await page.locator('.sd.timetable-page').waitFor({ state: 'visible' });
    assert.equal(page.context().pages().length, 1, 'campus entity results stay in the current application surface');
    await screenshot(page, `${name}-entity-search-navigation`);
    log(`${name}: class, teacher, course and exam links preserve their native campus destination and exam date`);
    await goto(page, '/');
}
async function searchRanges(page, name) {
    await page.waitForFunction(() => navigator.serviceWorker?.controller !== null && Boolean(navigator.serviceWorker?.controller));
    const requests = [], responses = [];
    // Index files contain solely the index and can be preloaded whole. The
    // much larger packs with postings and pages still use byte ranges.
    // At runtime the public pointer can already name a newer index than this build.
    const pack = url => url.origin === dataOrigin.origin && /^\/search\/v5-[^/]+\/pack-(?!000\.)\d+\.bin$/.test(url.pathname);
    // Idle warm-up can cache pack-000 (the index) before the first query.
    // Check the same postings and page archives in storage and on the wire.
    const cachedPacks = async () => {
        const urls = await page.evaluate(async name => {
            const cache = await caches.open(name);
            return (await cache.keys()).map(request => request.url);
        }, V5_DATA_CACHE);
        return urls.filter(url => pack(new URL(url)));
    };
    assert.deepEqual(await cachedPacks(), [], 'the first search starts without a complete cached search archive');
    const context = page.context();
    const onRequest = request => { if (pack(new URL(request.url()))) requests.push({ range: request.headers().range ?? null }); };
    const onResponse = response => { if (pack(new URL(response.url()))) responses.push({ status: response.status(), range: response.headers()['content-range'] ?? null }); };
    context.on('request', onRequest); context.on('response', onResponse);
    try {
        await goto(page, '/search/?' + new URLSearchParams({ q: 'B240402', scope: 'academic' }));
        assert(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the built worker controls the search document');
        await page.locator('.hits .hit').filter({ hasText: 'B240402' }).first().waitFor({ state: 'visible' });
        await searchGeometry(page);
        const field = page.locator('.search .sfield');
        const search = page.getByRole('textbox', { name: '搜索', exact: true });
        const icon = await field.locator('svg').boundingBox();
        await page.mouse.click(icon.x + icon.width / 2, icon.y + icon.height / 2);
        await inputFocus(search);
        await page.keyboard.press('Tab');
        assert.equal(await field.evaluate(node => getComputedStyle(node).outlineStyle), 'none');
        await field.click({ position: { x: 5, y: 20 } });
        await page.emulateMedia({ forcedColors: 'active' });
        await inputFocus(search);
        await page.emulateMedia({ forcedColors: 'none' });
        for (const query of [navigationMeeting.teachers[0].name, '高等数学']) {
            await search.fill(query);
            await page.waitForURL(url => url.searchParams.get('q') === query);
            await page.locator('.hits .hit').filter({ hasText: query }).first().waitFor({ state: 'visible' });
            assert.equal(await page.getByText('搜索暂时出了问题，请稍后重试。', { exact: true }).count(), 0);
        }
        assert(requests.length > 0 && responses.some(response => response.status === 206), 'real uncached pack range requests complete through the active worker');
        assert(requests.every(request => /^bytes=\d+-\d*$/.test(request.range ?? '')), 'neither the page nor its worker fetches a whole pack for an online range query');
        assert(responses.every(response => response.status === 206 && /^bytes \d+-\d+\/\d+$/.test(response.range ?? '')), 'range responses preserve their actual byte boundaries');
        assert.deepEqual(await cachedPacks(), [], 'online searches never cache a complete 16 MB pack as a side effect');
        await goto(page, '/search/?scope=community');
        const source = page.getByRole('button', { name: /^来源 / });
        for (const label of ['南邮历年资料', '南邮生存手册']) {
            await source.click();
            await page.getByRole('option', { name: label, exact: true }).click();
            await page.locator('.hits').getByText(label, { exact: true }).first().waitFor();
        }
        assert.equal(await page.getByRole('tab', { name: '考试资料', exact: true }).count(), 0);
        log(`${name}: active service worker, three successive real searches and ${responses.length} partial pack responses without a whole-pack download`);
    } finally {
        context.off('request', onRequest); context.off('response', onResponse);
        await goto(page, '/');
    }
}
async function selectValue(page, label, value) {
    await page.waitForFunction(({ label, value }) => [...document.querySelectorAll('.kn-filter-fields label')]
        .find(item => item.firstChild?.textContent === label)?.querySelector('select')?.value === value, { label, value });
}
async function openFilters(page) {
    await page.getByRole('button', { name: '筛选', exact: true }).click();
    await heading(page, '筛选课程');
}
async function knowledgeScope(page, cohort, major) {
    await page.waitForFunction(({ cohort, major }) => document.querySelector('.kn-scope')?.textContent?.includes(`${cohort}级 · ${major}`), { cohort, major });
}
async function closeFilters(page) {
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
}
async function compactFilters(page, name) {
    await knowledgeScope(page, person.grade, person.major);
    assert.equal(await page.getByRole('combobox').count(), 0, 'catalogue filters do not occupy the main page');
    await screenshot(page, `${name}-knowledge-catalogue`);
    const before = page.url();
    await openFilters(page);
    await selectValue(page, '入学年份', person.grade); await selectValue(page, '专业', person.major);
    for (const label of ['入学年份', '专业', '学年', '课程类别', '修读要求'])
        assert.equal(await page.getByRole('combobox', { name: label, exact: true }).count(), 1);
    async function setDraft() {
        await page.getByRole('combobox', { name: '入学年份', exact: true }).selectOption('2026');
        await page.getByRole('combobox', { name: '专业', exact: true }).selectOption('软件工程');
        await page.getByRole('combobox', { name: '学年', exact: true }).selectOption('大二');
        await page.getByRole('combobox', { name: '课程类别', exact: true }).selectOption('专业课');
        await page.getByRole('combobox', { name: '修读要求', exact: true }).selectOption('必修');
    }
    await setDraft();
    assert.equal(page.url(), before, 'draft changes do not write the page address');
    await knowledgeScope(page, person.grade, person.major);
    await closeFilters(page);
    assert.equal(page.url(), before, 'cancel leaves all filters unchanged');
    await openFilters(page);
    await selectValue(page, '入学年份', person.grade); await selectValue(page, '专业', person.major);
    await setDraft();
    await screenshot(page, `${name}-knowledge-filter-sheet`);
    await page.getByRole('button', { name: '应用筛选', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await knowledgeScope(page, '2026', '软件工程');
    assert.equal(new URL(page.url()).searchParams.get('grade'), '大二');
    assert.equal(new URL(page.url()).searchParams.get('category'), '专业课');
    assert.equal(new URL(page.url()).searchParams.get('nature'), '必修');
    assert((await page.locator('.kn-scope').innerText()).includes('3 项筛选'));
    await page.goBack();
    await knowledgeScope(page, person.grade, person.major);
    assert.equal(await page.getByRole('dialog').count(), 0, 'Back reaches the prior page without an overlay');
    await page.goForward();
    await knowledgeScope(page, '2026', '软件工程');
    assert.equal(await page.getByRole('dialog').count(), 0, 'Forward keeps the applied scope without a ghost sheet');
    const applied = page.url();
    await openFilters(page);
    await page.getByRole('button', { name: '重置', exact: true }).click();
    await selectValue(page, '入学年份', person.grade); await selectValue(page, '专业', person.major); await selectValue(page, '学年', '全部');
    assert.equal(page.url(), applied, 'reset only changes the draft until applied');
    await closeFilters(page);
    await knowledgeScope(page, '2026', '软件工程');
    await openFilters(page);
    await page.getByRole('button', { name: '重置', exact: true }).click();
    await page.getByRole('button', { name: '应用筛选', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await knowledgeScope(page, person.grade, person.major);
    for (const key of ['cohort', 'major', 'grade', 'category', 'nature']) assert(!new URL(page.url()).searchParams.has(key), `reset restores inherited ${key}`);
    for (const explicit of [{ cohort: '2026' }, { major: '软件工程' }]) {
        await goto(page, '/knowledge/?' + new URLSearchParams(explicit));
        await knowledgeScope(page, explicit.cohort ?? person.grade, explicit.major ?? person.major);
        await openFilters(page);
        await page.getByRole('combobox', { name: '学年', exact: true }).selectOption('大一');
        await page.getByRole('button', { name: '应用筛选', exact: true }).click();
        await page.getByRole('dialog').waitFor({ state: 'detached' });
        const current = new URL(page.url()).searchParams;
        assert.equal(current.get('grade'), '大一');
        assert.equal(current.get('cohort'), explicit.cohort ?? null, 'applying an advanced filter preserves year inheritance independently');
        assert.equal(current.get('major'), explicit.major ?? null, 'applying an advanced filter preserves major inheritance independently');
    }
    await goto(page, '/knowledge/');
    await knowledgeScope(page, person.grade, person.major);
    log(`${name}: compact filters, draft cancellation, one apply, Back/Forward and reset to class defaults`);
}
async function referenceCount(page, expected) {
    await page.waitForFunction(({ title, expected }) => [...document.querySelectorAll('.kn-refs')]
        .find(group => group.querySelector('.kn-ref-head b')?.textContent === title)?.querySelectorAll('.kn-ref-list button').length === expected,
    { title: material.title, expected });
}
async function goto(page, path) {
    const response = await page.goto(new URL(path, origin).href, { waitUntil: 'domcontentloaded' });
    assert.equal(response?.status(), 200, path);
}

async function noAvatarOverlap(page, selector) {
    if (page.viewportSize().width >= 1000) return;
    const collisions = await page.evaluate(selector => {
        const avatar = document.querySelector('[data-me]').getBoundingClientRect();
        return [...document.querySelectorAll(selector)].flatMap(element => {
            if (element.closest('[data-me]')) return [];
            const box = element.getBoundingClientRect();
            return box.width && box.height && Math.min(avatar.right, box.right) > Math.max(avatar.left, box.left)
                && Math.min(avatar.bottom, box.bottom) > Math.max(avatar.top, box.top) ? [element.textContent || element.getAttribute('aria-label') || selector] : [];
        });
    }, selector);
    assert.deepEqual(collisions, [], `the login entry must not cover ${selector}`);
}

async function searchGeometry(page) {
    const sizes = await page.evaluate(() => {
        const box = element => { const { x, right, width } = element.getBoundingClientRect(); return { x, right, width }; };
        const header = document.querySelector('.search .campus-header');
        const slot = header.querySelector('.campus-account-slot');
        return { field: box(header.querySelector('.sfield')), main: box(header.querySelector('.campus-header-main')),
            results: box(document.querySelector('.search .hits')), slot: box(slot), slotShown: getComputedStyle(slot).display !== 'none',
            gap: parseFloat(getComputedStyle(header).columnGap) || 0, document: document.documentElement.scrollWidth, viewport: innerWidth };
    });
    assert(sizes.document <= sizes.viewport + 1, 'search does not overflow the viewport');
    assert(Math.abs(sizes.field.width - sizes.main.width) <= 1, 'search fills the available shared-header main slot');
    assert(Math.abs(sizes.field.x - sizes.results.x) <= 1, 'search and results share their left edge');
    if (sizes.slotShown) assert(Math.abs(sizes.field.right + sizes.gap - sizes.slot.x) <= 1, 'search uses the remaining space beside the mobile account');
    else assert(Math.abs(sizes.field.right - sizes.results.right) <= 1, 'desktop search and results share a full column');
}

async function headerAligned(page, selector) {
    if (page.viewportSize().width >= 1000) return;
    await page.locator(selector).waitFor({ state: 'visible' });
    await page.locator('[data-me]').waitFor({ state: 'visible' });
    const delta = await page.evaluate(selector => {
        const avatar = document.querySelector('[data-me]').getBoundingClientRect();
        const entry = document.querySelector(selector).getBoundingClientRect();
        return entry.y + entry.height / 2 - avatar.y - avatar.height / 2;
    }, selector);
    assert(Math.abs(delta) <= 1, `the campus header and account entry share a centre line: ${selector}, difference ${delta}px`);
}

async function coldAvatar(viewport, name) {
    const context = await webContext({ viewport, colorScheme: 'dark', locale: 'zh-CN', serviceWorkers: 'block' });
    const page = await context.newPage();
    const previous = active; active = page;
    page.setDefaultTimeout(timeout);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let release;
    const ready = new Promise(resolve => { release = resolve; });
    const component = url => url.pathname.startsWith('/_astro/') && (/^MeApp\.[^/]+\.js$/.test(url.pathname.split('/').at(-1)) || avatarBundles.has(url.pathname.split('/').at(-1)));
    await context.route(component, async route => { await ready; await route.continue(); });
    try {
        await goto(page, '/');
        const placeholder = page.getByRole('status', { name: '正在加载个人菜单', exact: true });
        await placeholder.waitFor({ state: 'visible' });
        assert.equal(await page.locator('[data-me]').count(), 0, 'an unloaded account entry does not pretend to be interactive');
        assert.equal(await placeholder.locator('button,a').count(), 0);
        const before = await placeholder.boundingBox();
        await screenshot(page, `${name}-cold-avatar-loading`);
        release();
        const avatar = page.locator('[data-me]');
        await avatar.waitFor({ state: 'visible' });
        const after = await avatar.boundingBox();
        for (const dimension of ['x', 'y', 'width', 'height']) assert(Math.abs(before[dimension] - after[dimension]) <= 1, `avatar loading preserves its ${dimension}`);
        await avatar.click();
        await page.locator('[role="dialog"] .profile-menu .account-link').waitFor({ state: 'visible' });
        assert.equal(await page.getByRole('dialog').evaluate(element => element.parentElement === document.body), true, 'the menu portal escapes the header stacking context');
        const menu = page.getByRole('dialog');
        await menu.getByRole('link', { name: /收集.*意见反馈.*提供校园资料/ }).waitFor();
        assert.equal(await menu.locator('a[href*="/forms/"]').count(), 1);
        assert.equal(await menu.getByRole('link', { name: '成员' }).count(), 0);
        await screenshot(page, `${name}-cold-avatar-menu`);
        await menu.locator('[data-action="appearance"]').click();
        const visible = () => page.locator('.site-nav a:visible').evaluateAll(links => links.map(a => a.getAttribute('aria-label')));
        const defaults = ['日程', '搜索', '知识', '世界', 'AI'];
        assert.deepEqual(await visible(), defaults);
        assert.equal(await menu.getByRole('checkbox', { name: '日程', exact: true }).count(), 0);
        const toggle = label => menu.getByRole('checkbox', { name: label, exact: true }).click();
        await menu.getByRole('button', { name: '搜索下移' }).click();
        await toggle('收集');
        await toggle('学生发展中心');
        assert.deepEqual(await visible(), ['日程', '知识', '搜索', '世界', 'AI', '收集', '学生发展中心']);
        for (const link of (await visible()).slice(1)) await toggle(link);
        assert.deepEqual(await visible(), []);
        await menu.getByRole('button', { name: '恢复默认导航' }).click();
        assert.deepEqual(await visible(), defaults);
        await menu.getByRole('button', { name: '返回', exact: true }).click();
        assert.equal(await menu.getByText('课表设置', { exact: true }).count(), 0);
        await menu.getByRole('button', { name: /^日程管理/ }).click();
        const exams = menu.getByRole('button', { name: /^导入考表/ });
        await exams.waitFor();
        await menu.locator('[data-action=layers]').click();
        await menu.getByRole('button', { name: '返回', exact: true }).click();
        await menu.locator('[data-action=calendar]').waitFor();
        assert(await exams.isVisible(), 'the same schedule menu owns display, calendar and imports');
        await exams.click();
        await menu.locator('.import-guide li').first().waitFor();
        assert.deepEqual(await menu.locator('.import-guide li').allTextContents(), guide.exams);
        const accepts = await menu.locator('input[type=file]').getAttribute('accept');
        assert.deepEqual(accepts.split(',').sort(), ['.dbf', '.txt', '.xls', '.xlsx']);
        await closeSheet(page);
        await page.getByRole('dialog').waitFor({ state: 'detached' });
        await page.waitForFunction(() => !history.state?.linenSheet);
        assert.deepEqual(errors, [], 'loading and first account interaction cause no JavaScript errors');
        log(`${name}: cold avatar loading keeps its geometry, first interactive click opens a body-level menu`);
    } finally {
        release();
        await closeWebContext(context); active = previous;
    }
}

async function sheetHistory(page, name) {
    const baseLength = await page.evaluate(() => history.length);
    await openCourses(page);
    assert.equal(await page.evaluate(() => history.length), baseLength + 1, 'nested settings share one overlay history entry');
    await page.getByRole('button', { name: /^查看课程详情：/ }).first().click();
    await page.getByRole('heading', { name: '上课安排', exact: true }).waitFor();
    const routePreparation = await page.evaluateHandle(() => {
        const events = { started: false };
        document.addEventListener('astro:before-preparation', () => { events.started = true; }, { once: true });
        return events;
    });
    await page.goBack();
    await heading(page, '课程');
    assert.equal(await routePreparation.evaluate(events => events.started), false, 'the sheet consumes Back before the page router');
    await routePreparation.dispose();
    assert.equal(await page.evaluate(() => history.length), baseLength + 1);
    await page.getByRole('dialog').getByRole('button', { name: '添加课程', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: '手动添加课程', exact: true }).click();
    await heading(page, '手动添加课程');
    await page.keyboard.press('Escape');
    await heading(page, '添加课程');
    await page.keyboard.press('Escape');
    await heading(page, '课程');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '添加课程');
    await page.getByRole('dialog').getByRole('button', { name: '返回' }).click();
    await heading(page, '日程管理');
    // Reopen on the DOM removal itself, while the outgoing owner's history traversal can still be pending.
    await page.evaluate(() => new Promise(resolve => {
        const observer = new MutationObserver(() => {
            if (document.querySelector('[role="dialog"]')) return;
            observer.disconnect();
            document.querySelector('[data-me]').click();
            resolve();
        });
        observer.observe(document.body, { subtree: true, childList: true });
        document.querySelector('[role="dialog"] .linen-dismiss').click();
    }));
    await page.locator('[role="dialog"] .profile-menu .account-link').waitFor({ state: 'visible' });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.locator('[role="dialog"] .profile-menu .account-link').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => !history.state?.linenSheet);

    await openCourses(page);
    await page.getByRole('dialog').getByRole('button', { name: '添加课程', exact: true }).click();
    await page.getByRole('link', { name: '搜索全校课程', exact: true }).click();
    await page.getByRole('textbox', { name: '搜索', exact: true }).waitFor();
    await noAvatarOverlap(page, '.search .sfield');
    await page.goBack();
    await page.locator('.sd.timetable-page').waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.goForward();
    assert.equal(new URL(page.url()).pathname, '/search/');
    await page.getByRole('textbox', { name: '搜索', exact: true }).waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);

    if (page.viewportSize().width < 1000) {
        await goto(page, '/knowledge/?topic=' + encodeURIComponent(military.id));
        await heading(page, military.title);
        await noAvatarOverlap(page, '.kn-course-switch');
        await page.getByRole('button', { name: /课程目录$/ }).click();
        await page.getByRole('dialog').locator('.kn-course-head').click();
        await page.waitForURL(url => url.searchParams.get('course') === military.taught_by[0] && !url.searchParams.has('topic'));
        assert.equal(await page.getByRole('dialog').count(), 0);
        await page.goBack();
        await page.waitForURL(url => url.searchParams.get('topic') === military.id);
        await heading(page, military.title);
        assert.equal(await page.getByRole('dialog').count(), 0);
        await page.goForward();
        await page.waitForURL(url => url.searchParams.get('course') === military.taught_by[0] && !url.searchParams.has('topic'));
        assert.equal(await page.getByRole('dialog').count(), 0);
    }
    await goto(page, '/');
    log(`${name}: nested sheet handoff, Back/Escape, rapid reopen and real-page Back/Forward`);
}

async function mapAvailability(name, viewport) {
    const roomIndex = JSON.parse(await readFile(join(root, `public${release.base}/rooms/index.json`), 'utf8'));
    const knownDate = roomIndex.weeks[Math.floor(roomIndex.weeks.length / 2)].start;
    const failedDate = new Date(Date.parse(`${knownDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    for (const date of [knownDate, failedDate]) {
        const published = JSON.parse(await readFile(join(root, `public${release.base}/rooms/${roomIndex.term}/${date}.json`), 'utf8'));
        assert.equal(published.date, date, 'availability tests use actual published day files');
    }
    const context = await webContext({ viewport, colorScheme: 'dark', locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });
    await context.addInitScript(() => localStorage.setItem('studev_ball_hinted', '1'));
    const page = await context.newPage();
    const previous = active; active = page;
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    let releaseRequest;
    const pending = new Promise(resolve => { releaseRequest = resolve; });
    let failedRequests = 0;
    // The app discovers newer public data independently of its bundled release. Inject the selected day, not one
    // historical release directory, so a legitimate pointer advance cannot bypass the intended unavailable response.
    const failedDay = url => url.origin === dataOrigin.origin && url.pathname.endsWith(`/rooms/${roomIndex.term}/${failedDate}.json`);
    await page.route(failedDay, async route => {
        failedRequests++;
        await pending;
        await route.fulfill({ status: 503, contentType: 'text/plain', body: 'Deliberate day-file availability test' });
    });
    const mapUrl = (date, place) => new URL(`/map/?t=${date}T08:00${place ? `&place=${encodeURIComponent(place)}&f=1` : ''}`, origin).href;
    const unknown = worldCopy.roomDayUnknown;
    async function unknownOccupancy() {
        await page.locator('.mbody').getByText(unknown, { exact: true }).waitFor({ state: 'visible' });
        const text = await page.locator('.mbody').innerText();
        assert(!/\d+\s*\/\s*\d+ 间空闲|这一层此刻没有空教室|\d+ 间空教室/.test(text), 'an unavailable day never means zero free classrooms');
        assert.equal(await page.locator('.labels .lb.teach .n').count(), 0, 'unknown occupancy has no numeric building labels');
    }
    try {
        await page.goto(mapUrl(knownDate, '仙林/教3'));
        await page.locator('.mbody .msum').filter({ hasText: /\d+\s*\/\s*\d+ 间空闲/ }).waitFor({ state: 'visible' });
        await page.locator('.floors button').first().waitFor({ state: 'visible' });
        await page.waitForFunction(() => document.querySelectorAll('.labels .lb.teach .n').length > 0);
        assert(await page.locator('.labels .lb.teach .n').count() > 0, 'known day occupancy still produces actual free counts');
        const frames = page.evaluate(async date => {
            const observed = [];
            for (let frame = 0; frame < 30; frame++) {
                await new Promise(resolve => requestAnimationFrame(resolve));
                if (new URL(location.href).searchParams.get('t')?.startsWith(date)) observed.push({
                    dateText: document.querySelector('.rdate')?.textContent || '',
                    text: document.querySelector('.mbody')?.textContent || '',
                    counts: document.querySelectorAll('.labels .lb.teach .n').length,
                });
            }
            return observed;
        }, failedDate);
        await page.getByRole('button', { name: '后一天', exact: true }).click();
        await page.waitForURL(url => url.searchParams.get('t')?.startsWith(failedDate));
        await unknownOccupancy();
        const observed = await frames;
        await writeFile(join(output, `${name}-map-date-frames.json`), JSON.stringify(observed, null, 2));
        assert(observed.length > 0, 'the unavailable day is observed while its request is still pending');
        for (const frame of observed) {
            assert(!/\d+\s*\/\s*\d+ 间空闲|这一层此刻没有空教室/.test(frame.text), 'date changes do not flash the previous day as current availability');
            assert.equal(frame.counts, 0, 'loading a different day never flashes numeric building counts');
        }
        const failedResponse = page.waitForResponse(response => failedDay(new URL(response.url())) && response.status() === 503);
        releaseRequest();
        await failedResponse;
        await unknownOccupancy();
        await page.locator('.floors').getByRole('button', { name: '2', exact: true }).click();
        await page.locator('.mbody h2').filter({ hasText: '教3 2 层' }).waitFor({ state: 'visible' });
        await unknownOccupancy();
        assert.equal(await page.getByRole('link', { name: '整栋楼的安排', exact: true }).count(), 1, 'building browsing remains available without day occupancy');
        await screenshot(page, `${name}-map-day-unavailable`);

        await page.goto(mapUrl(failedDate, '仙林/教3-101'));
        await unknownOccupancy();
        assert.equal(await page.getByRole('button', { name: '去这里', exact: true }).count(), 1, 'room navigation remains available without day occupancy');
        await page.goto(mapUrl(failedDate));
        await unknownOccupancy();
        assert((await page.locator('.mbody').innerText()).includes('此刻可以去'), 'campus recommendations remain available without day occupancy');
        assert(failedRequests >= 3, 'building, room and campus-summary checks each exercise the actual unavailable day request');
        assert.deepEqual(errors, [], 'unavailable room-day requests cause no JavaScript errors');
        log(`${name}: real room-day loading/503 stays unknown across building, room and campus summary without false zero counts`);
    } finally {
        releaseRequest();
        await closeWebContext(context); active = previous;
    }
}

try {
    await scheduleSync(browser, origin, release.teaching, output, schoolTerms.flatMap(t => t.schedule?.teaching ?? []));
    log('One schedule switch, device receipt, conflict resolution, lost reply and cloud clear');
    await localTimetable();
    await openingSemester();
    await guideEditions();
    await taskSuggestions();
    await taskRows();
    await firstOfflineSemester();
    await manualExamWithUpdate();
    await reviewedSitting();
    await shortScheduleLabels();
    for (const [name, viewport] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1440, height: 1000 }]]) {
        await coldAvatar(viewport, name);
        const context = await webContext({ viewport, colorScheme: 'dark', locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
        await context.addInitScript(() => {
            if (!localStorage.getItem('studev_prefs')) localStorage.setItem('studev_prefs', JSON.stringify({ class: 'B240402', appearance: 'dark' }));
        });
        const page = await context.newPage(); active = page;
        page.setDefaultTimeout(timeout);
        const errors = [];
        const dataErrors = [];
        page.on('pageerror', error => errors.push(error.stack || error.message));
        page.on('response', response => {
            const url = new URL(response.url());
            if (url.origin === dataOrigin.origin && /^\/(data|space|knowledge|search|texts)\//.test(url.pathname) && response.status() >= 400) dataErrors.push(`${response.status()} ${url.pathname}`);
        });
        page.on('requestfailed', request => {
            const url = new URL(request.url());
            if (url.origin === dataOrigin.origin && /^\/(data|space|knowledge|search|texts)\//.test(url.pathname) && !request.failure()?.errorText.includes('ERR_ABORTED')) dataErrors.push(`${request.failure()?.errorText} ${url.pathname}`);
        });

        await goto(page, '/');
        await page.locator('[data-me]').waitFor({ state: 'visible' });
        assert.equal(await page.locator('[data-me-name]').textContent(), '未登录');
        await headerAligned(page, '.timetable-page .linen-heading');
        await appearanceNavigation(page);
        await timetableNavigation(page, name);
        await examsHistory(page, name);
        await searchRanges(page, name);
        await searchNavigation(page, name);
        await sheetHistory(page, name);
        await openCourses(page);
        await screenshot(page, `${name}-my-courses`);
        const courseButton = page.getByRole('button', { name: /^查看课程详情：/ }).first();
        const courseName = (await courseButton.getAttribute('aria-label')).replace('查看课程详情：', '');
        const originalLabs = (await prefs(page)).labs || {};
        await courseButton.click();
        await heading(page, courseName);
        await page.getByRole('heading', { name: '上课安排', exact: true }).waitFor({ state: 'visible' });
        await page.getByRole('button', { name: '编辑名称', exact: true }).click();
        await page.getByLabel('课程显示名称').fill('验收课程名称');
        await page.getByRole('button', { name: '保存名称', exact: true }).click();
        await heading(page, '验收课程名称');
        assert(Object.values((await prefs(page)).timetable[release.teaching].names).includes('验收课程名称'));
        await page.getByRole('button', { name: '编辑名称', exact: true }).click();
        await page.getByRole('button', { name: '恢复原名', exact: true }).click();
        await heading(page, courseName);
        await page.getByRole('button', { name: '从我的课表隐藏', exact: true }).click();
        await heading(page, '课程');
        assert.equal((await prefs(page)).timetable[release.teaching].hidden.length, 1);
        assert.deepEqual((await prefs(page)).labs || {}, originalLabs, 'hiding a lecture does not cancel its lab');
        await page.getByRole('tab', { name: '已隐藏', exact: true }).click();
        await page.getByRole('button', { name: `查看课程详情：${courseName}`, exact: true }).click();
        await page.getByRole('button', { name: '恢复到课表', exact: true }).click();
        await page.getByRole('tab', { name: '已显示', exact: true }).click();
        await page.getByRole('button', { name: `查看课程详情：${courseName}`, exact: true }).waitFor({ state: 'visible' });
        log(`${name}: public course details, rename, restore, hide and restore preserve labs`);

        await page.getByRole('dialog').getByRole('button', { name: '添加课程', exact: true }).click();
        await page.getByRole('dialog').getByRole('button', { name: '手动添加课程', exact: true }).click();
        await heading(page, '手动添加课程');
        await page.getByLabel('课程名称', { exact: true }).fill('验收自定义课程');
        await page.getByLabel(/^周次/).fill('1-8');
        await page.getByLabel('地点（可不填）', { exact: true }).fill('教1-101');
        await page.getByLabel('教师（选填）', { exact: true }).fill('验收教师');
        await page.getByRole('dialog').getByRole('button', { name: '添加课程', exact: true }).click();
        await page.getByRole('button', { name: '查看课程详情：验收自定义课程', exact: true }).click();
        await heading(page, '验收自定义课程');
        const custom = (await prefs(page)).timetable[release.teaching].custom;
        assert.equal(custom.length, 1);
        const id = custom[0].id;
        await page.getByText('验收教师', { exact: true }).waitFor({ state: 'visible' });
        await page.getByRole('button', { name: '编辑课程', exact: true }).click();
        await heading(page, '编辑课程');
        await page.getByLabel('课程名称', { exact: true }).fill('验收课程已编辑');
        await page.getByRole('combobox', { name: '从第几节', exact: true }).selectOption('6');
        await page.getByRole('combobox', { name: '到第几节', exact: true }).selectOption('7');
        await page.getByLabel('地点（可不填）', { exact: true }).fill('教1-102');
        await page.getByRole('button', { name: '保存修改', exact: true }).click();
        await heading(page, '验收课程已编辑');
        const changed = (await prefs(page)).timetable[release.teaching].custom;
        assert.equal(changed.length, 1); assert.equal(changed[0].id, id); assert.deepEqual(changed[0].periods, [6, 7]); assert.equal(changed[0].room, '教1-102');
        await screenshot(page, `${name}-course-detail`);
        await page.getByRole('button', { name: '移除这门课', exact: true }).click();
        await heading(page, '课程');
        assert.equal((await prefs(page)).timetable?.[release.teaching]?.custom?.length || 0, 0);
        await closeSheet(page);
        await page.locator('[data-me]:visible').first().click();
        await page.getByRole('dialog').getByRole('button', { name: /^日程管理/ }).click();
        await heading(page, '日程管理');
        await page.getByRole('button', { name: '导入实验表', exact: true }).click();
        await heading(page, '实验安排');
        await importLab(page, lastLab, false);
        const labCourses = page.getByRole('dialog').locator('.lab-course');
        await labCourses.first().waitFor();
        // Measure in one frame while the sheet slides into place.
        const labRows = await labCourses.evaluateAll(courses => courses.map(course => {
            const summary = course.querySelector('.linen-disclosure');
            const row = summary.getBoundingClientRect();
            const name = summary.querySelector('.v').getBoundingClientRect();
            const count = summary.querySelector('small');
            const total = count.getBoundingClientRect();
            return { label: count.innerText, switchX: course.querySelector('[role=switch]').getBoundingClientRect().left - row.right,
                gap: total.left - name.right, offset: (total.top + total.bottom - row.top - row.bottom) / 2 };
        }));
        for (const row of labRows) {
            assert.match(row.label, /^\d+ 次$/);
            assert(row.switchX > 0, 'independent participation switch sits to the right of disclosure');
            assert(row.gap > 0 && Math.abs(row.offset) < 1, 'lab count stays on the right and vertically centered');
        }
        const beforeLabs = (await prefs(page)).labs || {};
        const beforeTimetable = (await prefs(page)).timetable || {};
        const firstCourse = labCourses.first();
        const disclose = firstCourse.locator('.linen-disclosure');
        const attend = firstCourse.getByRole('switch');
        await attend.click();
        assert.equal(await disclose.getAttribute('aria-expanded'), 'false');
        assert.equal(await attend.getAttribute('aria-checked'), 'false');
        await disclose.click();
        assert.equal(await firstCourse.locator('.linen-row').count(), parseInt(labRows[0].label));
        assert.equal(await firstCourse.getByRole('button', { name: '不参加' }).first().isDisabled(), true);
        await attend.click();
        assert.equal(await disclose.getAttribute('aria-expanded'), 'true');
        assert.equal(await firstCourse.getByRole('button', { name: '不参加' }).first().isEnabled(), true);
        await disclose.click();
        assert.deepEqual((await prefs(page)).labs || {}, beforeLabs);
        assert.deepEqual((await prefs(page)).timetable || {}, beforeTimetable);
        await screenshot(page, `${name}-labs`);
        await page.getByText('移除实验表', { exact: true }).click();
        await page.getByText('确认移除', { exact: true }).click();
        await labCourses.first().waitFor({ state: 'hidden' });
        await closeSheet(page);
        log(`${name}: custom course add/edit/same id/delete and independent lab settings`);

        await openCourses(page);
        await page.getByRole('dialog').getByRole('button', { name: '添加课程', exact: true }).click();
        await page.getByRole('link', { name: '搜索全校课程', exact: true }).click();
        await page.getByRole('textbox', { name: '搜索', exact: true }).fill('高等数学');
        await noAvatarOverlap(page, '.search .sfield');
        await headerAligned(page, '.search .sfield');
        await page.locator('.hits button.hit.entity').first().click();
        await page.getByRole('dialog').locator('.sheet-list a.res').first().click();
        await page.getByRole('button', { name: '加入课表', exact: true }).waitFor({ state: 'visible' });
        const addedId = new URL(page.url()).searchParams.get('preview');
        const addedName = await page.locator('.dock > .m').evaluate(element => [...element.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join('').trim());
        assert(addedId && addedName);
        await page.getByRole('button', { name: '加入课表', exact: true }).click();
        await page.waitForFunction(() => !document.querySelector('.dock'));
        assert((await prefs(page)).timetable[release.teaching].added.includes(addedId));
        await openCourses(page);
        await page.getByRole('button', { name: `查看课程详情：${addedName}`, exact: true }).click();
        await page.getByText('从全校课程添加', { exact: true }).waitFor({ state: 'visible' });
        await page.getByRole('button', { name: '移除这门课', exact: true }).click();
        await heading(page, '课程');
        assert(!(await prefs(page)).timetable?.[release.teaching]?.added?.includes(addedId));
        await closeSheet(page);
        log(`${name}: real course search, teaching-class preview, add and remove`);

        await goto(page, '/knowledge/');
        await headerAligned(page, '.knowledge .ph h1');
        await compactFilters(page, name);
        await page.getByRole('tab', { name: '课程关系', exact: true }).click();
        const diagram = page.locator('.kn-graph figure.doc-diagram svg');
        await diagram.waitFor({ state: 'visible' });
        assert((await diagram.locator('path').count()) > 0, 'the graph contains actual connections');
        const focusCourse = page.getByRole('button', { name: /^查看课程 / });
        await focusCourse.click();
        await page.getByRole('option', { name: '全部关系', exact: true }).click();
        await diagram.waitFor({ state: 'visible' });
        await screenshot(page, `${name}-course-relations-overview`);
        await focusCourse.click();
        const option = page.getByRole('option').nth(1);
        const code = await option.locator('small').innerText();
        const courseTitle = await option.locator('.linen-summary > span').innerText();
        const filter = page.getByRole('combobox', { name: '搜索课程名称或课程号' });
        await filter.fill(code);
        await page.getByRole('option').filter({ hasText: courseTitle }).first().click();
        await page.waitForURL(url => url.searchParams.get('focus') === code);
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await page.reload();
        await focusCourse.waitFor();
        assert.equal(await focusCourse.locator('span').last().innerText(), courseTitle);
        await diagram.waitFor({ state: 'visible' });
        await screenshot(page, `${name}-course-relations-focus`);
        await goto(page, '/knowledge/?cohort=2026&major=' + encodeURIComponent('软件工程'));
        await knowledgeScope(page, '2026', '软件工程');
        await openFilters(page);
        await selectValue(page, '入学年份', '2026'); await selectValue(page, '专业', '软件工程');
        await closeFilters(page);
        assert.equal((await prefs(page)).class, 'B240402');
        log(`${name}: class-based knowledge defaults, explicit shared filters and connected graphs`);

        await goto(page, '/knowledge/?course=' + encodeURIComponent(sports.id));
        await page.locator('.kn-home .kn-doc .doc').waitFor({ state: 'visible' });
        await page.getByRole('heading', { name: sports.name, exact: true }).waitFor({ state: 'visible' });
        assert.equal(await page.getByRole('button', { name: /目录/ }).count(), 0, 'the course home is already its outline');
        assert.equal(await page.getByRole('heading', { name: sports.name, exact: true }).count(), 1);
        assert.equal(await page.locator('.kn-tree').count(), 0);
        assert.equal(await page.getByText(/章节和知识点由课件/).count(), 0);
        await screenshot(page, `${name}-course-home`);

        const retryTopic = knowledge.topics.find(topic => sports.chapters.some(chapter => chapter.topics.includes(topic.id)));
        assert(retryTopic);
        const retryUrl = new URL(`${release.knowledge_base}/${retryTopic.path.split('/').map(encodeURIComponent).join('/')}`, dataOrigin).href;
        // A normal warm PWA correctly serves this document from its worker cache. Test network failure in
        // a separate clean browser context without a worker, so the real fetch is actually made to fail.
        const availability = await webContext({ viewport, colorScheme: 'dark', locale: 'zh-CN', serviceWorkers: 'block' });
        const retryPage = await availability.newPage(); active = retryPage;
        let failures = 0;
        const retryErrors = [];
        retryPage.on('pageerror', error => retryErrors.push(error.message));
        await retryPage.route(retryUrl, async route => { failures++; await route.fulfill({ status: 503, contentType: 'text/plain', body: 'Deliberate one-request availability test' }); });
        await goto(retryPage, '/knowledge/?topic=' + encodeURIComponent(retryTopic.id));
        const failure = retryPage.getByRole('alert').filter({ hasText: '内容暂时无法加载' });
        await failure.waitFor({ state: 'visible' });
        assert.equal(failures, 1, 'the actual document request received the injected HTTP error');
        await screenshot(retryPage, `${name}-document-retry`);
        await retryPage.unroute(retryUrl);
        await failure.getByRole('button', { name: '重试', exact: true }).click();
        await retryPage.locator('.kn-doc .doc').waitFor({ state: 'visible' });
        await heading(retryPage, retryTopic.title);
        assert.equal(await retryPage.getByRole('alert').filter({ hasText: '内容暂时无法加载' }).count(), 0);
        assert.deepEqual(retryErrors, []);
        await closeWebContext(availability); active = page;
        log(`${name}: document availability error and successful in-place retry`);

        await goto(page, '/knowledge/?topic=' + encodeURIComponent(military.id));
        const refGroup = page.locator('.kn-refs').filter({ has: page.getByText(material.title, { exact: true }) });
        await refGroup.waitFor({ state: 'visible' });
        await noAvatarOverlap(page, '.kn-course-switch');
        await headerAligned(page, '.kn-bar .back');
        await headerAligned(page, '.kn-course-switch');
        await referenceCount(page, 3);
        await refGroup.locator('.kn-ref-list button small').first().waitFor({ state: 'visible' });
        await refGroup.scrollIntoViewIfNeeded();
        if (viewport.width < 1000) {
            const avatar = await page.locator('[data-me]').boundingBox();
            assert(avatar.y + avatar.height < 0, 'the mobile avatar scrolls away with the document and cannot obscure the passage');
        }
        await screenshot(page, `${name}-references-preview`);
        await refGroup.getByRole('button', { name: `展开全部 ${references.length} 处`, exact: true }).click();
        await referenceCount(page, references.length);
        await refGroup.getByRole('button', { name: '收起', exact: true }).click();
        await referenceCount(page, 3);
        await refGroup.locator('.kn-ref-list button').first().click();
        await page.waitForURL(url => url.searchParams.get('material') === materialPath && decodeURIComponent(url.hash.slice(1)) === references[0].anchor);
        const passage = page.locator('.kn-q.here');
        await passage.waitFor({ state: 'visible' });
        await passage.getByRole('button', { name: military.title, exact: true }).click();
        await page.waitForURL(url => url.searchParams.get('topic') === military.id);
        await heading(page, military.title);
        log(`${name}: course home without duplicate outline and ${references.length} references preview/expand/collapse/exact passage/backlink`);

        log(`${name}: ${await inspectAiTrace(page, { root, output, name })}`);
        await noAvatarOverlap(page, '.ai-bar button');
        await headerAligned(page, '.ai-menu-btn');
        const model = await page.locator('.ai-compose .ai-model-b').boundingBox();
        const send = await page.locator('.ai-compose .ai-send').boundingBox();
        assert(model && send && model.x + model.width <= send.x + 1 && Math.abs(model.y + model.height / 2 - send.y - send.height / 2) <= 2,
            'the model picker and send button share the right-hand composer row');
        await page.locator('.ai-compose').click({ position: { x: 34, y: 4 } });
        await inputFocus(page.getByRole('textbox', { name: '问点什么', exact: true }));
        await page.keyboard.press('Tab');
        await inputFocus(page.getByRole('button', { name: /^工具权限，/ }));
        const chats = page.getByRole('button', { name: '对话列表', exact: true });
        if (await chats.isVisible()) await chats.click();
        const history = page.getByRole('searchbox', { name: '搜索对话', exact: true });
        await history.click();
        await inputFocus(history);

        await mapAvailability(name, viewport);

        assert.deepEqual(errors, [], `${name} JavaScript errors`);
        assert.deepEqual(dataErrors, [], `${name} failed application data requests`);
        await closeWebContext(context); active = null;
    }
    await writeFile(join(output, 'result.json'), JSON.stringify({ site: origin.href, release: release.version, passed: results }, null, 2));
} catch (error) {
    if (active && !active.isClosed()) {
        await screenshot(active, 'failure').catch(() => {});
        await writeFile(join(output, 'failure.txt'), `${error.stack}\n\n${await active.locator('body').innerText().catch(() => '')}`);
    }
    throw error;
} finally { await browser.close(); if (site) await site.close(); }
