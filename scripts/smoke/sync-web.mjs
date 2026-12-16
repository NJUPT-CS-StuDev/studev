import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createRepository } from '../../server/store.mjs';
import { createSyncService } from '../../server/sync.mjs';
import { memoryBlob } from '../../server/tests/fixtures.mjs';

// The browser and a second client exchange real requests against the same
// in-memory repository. No account cookies or network writes leave this test.
export async function scheduleSync(browser, origin, term, output, terms) {
    const context = await browser.newContext({ viewport: { width: 1320, height: 770 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const session = { user: { id: 'schedule-example', nickname: '同学', role: 'user', status: 'active', revision: 1,
        profileComplete: true, identityVerified: true }, csrfToken: 'test-only', mfaVerified: true };
    const account = session.user.id, key = 'studev_personal:' + account + ':' + term;
    const repo = createRepository(memoryBlob(), { secret: 's'.repeat(48) });
    const serve = createSyncService({ repo, identity: { authenticate: async () => session } });
    const endpoint = '/api/platform/sync';
    async function exchange(data) {
        const request = new Request(new URL(endpoint, origin), { method: 'POST',
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
        return (await serve({ request }, endpoint)).json();
    }
    const edit = (revision, changes, id = term) => exchange({ account, client: 'android', tasks: [], schedules: [{ term: id, revision, changes }] });
    const other = terms.find(id => id !== term);
    const remove = '移除第' + (term.endsWith('-1') ? '一' : '二') + '学期的云端课表和考表';
    const end = (period) => ({ last: { course: { name: '课程甲', date: term.slice(0, 4) + '-12-02', period } } });
    const sent = [];
    let lose = false;
    await context.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== origin.origin) return route.abort();
        if (url.pathname === '/api/platform/auth/session') return route.fulfill({ json: session });
        if (url.pathname === endpoint) {
            const data = request.postDataJSON();
            sent.push(data);
            const result = await exchange(data);
            if (lose) { lose = false; return route.abort(); }
            return route.fulfill({ json: result });
        }
        if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 404, json: {} });
        return route.continue();
    });
    const dialog = page.getByRole('dialog');
    const button = name => dialog.getByRole('button', { name });
    const toggle = dialog.getByRole('switch');
    const synced = dialog.getByText('已同步', { exact: true });
    const local = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
    const pending = async period => page.evaluate(({ key, plan }) => {
        const stored = JSON.parse(localStorage.getItem(key));
        localStorage.setItem(key, JSON.stringify({ ...stored, plan, pending: ['last'] }));
        window.dispatchEvent(new Event('studev:personal'));
    }, { key, plan: end(period) });
    try {
        const otherPlan = other ? (await edit(0, end(3), other)).schedules[other].plan : null;
        const seed = await edit(0, end(2));
        await context.addInitScript(user => {
            localStorage.setItem('studev_auth_user', JSON.stringify(user));
            localStorage.setItem('studev_session_generation', 'fixture');
            localStorage.setItem('studev_session_renewed_at', String(Date.now()));
        }, session.user);
        await page.goto(origin.href, { waitUntil: 'domcontentloaded' });
        await page.locator('.timetable-page .linen-header').getByRole('button', { name: '日程管理', exact: true }).click();
        await button(/^日程同步/).click();
        await toggle.waitFor();
        assert.equal(await toggle.getAttribute('aria-checked'), 'false');
        assert.equal(sent.length, 0);
        await toggle.click();
        await synced.waitFor();
        assert.equal(sent.length, 1);
        assert.deepEqual(sent[0].schedules, (terms.length ? terms : [term]).map(term => ({ term })));
        assert.deepEqual((await local()).plan, seed.schedules[term].plan);
        if (other) assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).plan,
            'studev_personal:' + account + ':' + other), otherPlan);
        await dialog.getByText('Android · 调整了结课时间').waitFor();
        await dialog.screenshot({ path: join(output, 'sync.png') });

        await toggle.click();
        const prior = sent.length;
        await pending(4);
        await edit(1, end(5));
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        assert.equal(sent.length, prior);
        await toggle.click();
        await button('保留本机修改').waitFor();
        assert.deepEqual((await local()).plan, end(4));
        await dialog.screenshot({ path: join(output, 'sync-compare.png') });
        const confirm = page.locator('.linen-panel');
        await button('采用云端修改').click();
        await confirm.getByRole('button', { name: '采用云端修改' }).click();
        await synced.waitFor();
        assert.deepEqual((await local()).plan, end(5));

        lose = true;
        await pending(7);
        await button('重试').waitFor();
        assert.deepEqual((await local()).pending, ['last']);
        await button('重试').click();
        await synced.waitFor();
        assert.deepEqual(await local(), { plan: end(7), revision: 3 });
        assert.equal(await button(remove).count(), 0);
        const options = dialog.locator('summary').filter({ hasText: '同步选项' });
        // Exercise the native disclosure, including the installed theme and keyboard behavior.
        await page.emulateMedia({ reducedMotion: 'reduce' });
        const indicator = () => options.evaluate(row => {
            const arrow = getComputedStyle(row, '::after');
            return [getComputedStyle(row).listStyleType, getComputedStyle(row, '::marker').content,
                row.querySelectorAll('svg').length, arrow.maskImage !== 'none', arrow.width, arrow.transform];
        });
        assert.deepEqual(await indicator(), ['none', '""', 0, true, '14px', 'none']);
        await options.press('Space');
        assert.deepEqual(await indicator(), ['none', '""', 0, true, '14px', 'matrix(0, 1, -1, 0, 0, 0)']);
        await dialog.screenshot({ path: join(output, 'sync-options.png') });
        await options.press('Enter');
        assert.equal(await options.evaluate(row => row.parentElement.open), false);
        await options.click();
        await button(remove).click();
        await confirm.getByRole('button', { name: '取消' }).click();
        assert.deepEqual((await local()).plan, end(7));
        await button(remove).click();
        await confirm.getByRole('button', { name: '移除', exact: true }).click();
        await dialog.getByRole('switch', { checked: false }).waitFor();
        assert.deepEqual(await local(), { plan: end(7) });
        const remote = await exchange({ account, client: 'windows', tasks: [], schedules: (terms.length ? terms : [term]).map(term => ({ term })) });
        assert.equal(remote.schedules[term].plan, null);
        assert.equal(remote.schedules[term].revision, 4);
        if (other) assert.deepEqual(remote.schedules[other].plan, otherPlan);
        assert(sent.every(data => data.account === account && data.client === 'web' && data.schedules.some(item => item.term === term)));
    } catch (error) {
        console.error('Sync exchanges:', sent.map(({ schedules }) => schedules.map(s => [s.term, s.revision, Object.keys(s.changes ?? {})])));
        console.error((await page.locator('body').innerText()).slice(-520));
        throw error;
    } finally { await context.close(); }
}
