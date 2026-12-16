import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlatformHandler } from '../app.mjs';
import { totpCode } from '../totp.mjs';
import { declaredFile, memoryBlob, memoryGateway, requestClient, testEnvironment } from './fixtures.mjs';

const itemPath = id => `/collections/items/${id}`;
const roundPath = item => `${itemPath(item.id)}/rounds/${item.rounds[0].id}`;
const recordPath = id => `/collections/submissions/${id}`;
const complete = (client, begun) => client.call(`${recordPath(begun.body.receiptId)}/complete`, {
  method: 'POST', body: { receiptToken: begun.body.receiptToken },
});
const create = (client, { fields, allowEdit, requireReview, maxPerUser, ...metadata }) => client.call('/collections/items', {
  method: 'POST', body: { issuerOrganizationId: 'student-development', issuerTitle: '', targetMode: 'open',
    status: 'published', visibility: 'members', term: '2026-2027-1', ...metadata, rounds: [{ id: 'main', label: '填写', fields, allowEdit, requireReview, maxPerUser }],
  },
});

async function fixture() {
  const data = await testEnvironment(); const store = memoryBlob(), gateway = memoryGateway();
  let clock = 1_800_000_000_000;
  const handle = createPlatformHandler({ getStore: () => store, getGateway: () => gateway, now: () => clock });
  const client = () => requestClient(handle, data.env), owner = client();
  let result = await owner.call('/auth/login', { method: 'POST', body: { studentId: data.env.PLATFORM_OWNER_STUDENT_ID, password: data.password } });
  assert.equal(result.status, 200); assert.equal(result.body.passwordChangeRequired, true);
  assert.equal((await owner.call('/collections')).status, 403);
  const ownerPassword = data.password + '-new';
  assert.equal((await owner.call('/auth/password', { method: 'POST', body: { currentPassword: data.password, newPassword: ownerPassword } })).status, 200);
  result = await owner.call('/auth/login', { method: 'POST', body: { studentId: data.env.PLATFORM_OWNER_STUDENT_ID, password: ownerPassword } });
  assert.equal(result.status, 200); assert.equal(result.body.enrollmentRequired, true);
  const setup = await owner.call('/auth/totp/setup', { method: 'POST', body: { password: ownerPassword } });
  assert.equal(setup.status, 200);
  result = await owner.call('/auth/totp/confirm', { method: 'POST', body: { code: totpCode(setup.body.secret, Math.floor(clock / 30000)) } });
  assert.equal(result.status, 200); assert.equal(result.body.recoveryCodes.length, 10);
  const ownerState = await owner.call('/auth/session');
  assert.equal((await owner.call('/auth/profile', { method: 'POST', body: { studentId: 'TESTOWNER01', realName: '测试站长', revision: ownerState.body.user.revision } })).status, 200);
  assert.equal((await owner.call('/collections')).status, 200);
  async function member(qq, nickname) {
    const user = client(); const registered = await user.call('/auth/register', { method: 'POST', body: { qq, nickname, studentId: `TEST${qq}`, realName: nickname, password: data.password } });
    assert.equal(registered.status, 201);
    assert.equal((await user.call('/auth/login', { method: 'POST', body: { studentId: `TEST${qq}`, password: data.password } })).status, 200);
    return { client: user, user: registered.body.user };
  }
  return { ...data, store, gateway, owner, client, member, advance: (ms) => { clock += ms; }, ownerFactor: () => {
    clock += 30000;
    return totpCode(setup.body.secret, Math.floor(clock / 30000));
  } };
}

test('an existing account can sign in without the owner bootstrap student ID', async () => {
  const f = await fixture();
  const member = await f.member('100002', '已注册成员');
  delete f.env.PLATFORM_OWNER_STUDENT_ID;
  const login = await f.client().call('/auth/login', { method: 'POST', body: {
    studentId: member.user.studentId, password: f.password,
  } });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.id, member.user.id);
});

test('real identity and collection services compose: private mixed submissions, immutable download, edit, review and CSV', async () => {
  const f = await fixture(); const a = await f.member('100002', '成员甲'), b = await f.member('100003', '成员乙');
  const formResult = await create(f.owner, {
    name: '混合收集', description: '合成测试', allowEdit: true, requireReview: true, maxPerUser: 2,
    fields: [{ id: 'note', type: 'text', label: '说明', required: true }, { id: 'upload', type: 'file', label: '附件', required: true, maxFiles: 1, extensions: ['txt'] }],
  });
  assert.equal(formResult.status, 201); const item = formResult.body.item;
  const missingCsrf = await a.client.call(`${roundPath(item)}/submissions`, { method: 'POST', headers: { 'X-CSRF-Token': '' }, body: { answers: { note: 'hello' }, files: [] } });
  assert.equal(missingCsrf.status, 403);
  const created = await a.client.call(`${roundPath(item)}/submissions`, { method: 'POST', body: { answers: { note: '=unsafe spreadsheet formula' }, files: [declaredFile('upload', 'fixture.txt', 'fixture')] } });
  assert.equal(created.status, 201); const id = created.body.submission.id;
  f.gateway.upload(f.gateway.uploads.at(-1), Buffer.from('fixture'));
  const completed = await complete(a.client, created);
  assert.equal(completed.status, 200); assert.equal(completed.body.submission.status, 'pending_review');
  assert.equal((await b.client.call(recordPath(id))).status, 404);
  assert.equal((await f.client().call(recordPath(id), { headers: { 'X-Receipt-Token': created.body.receiptToken } })).status, 401);
  assert.equal((await a.client.call('/collections/mine')).body.items.length, 1);
  assert.equal((await b.client.call('/collections/mine')).body.items.length, 0);
  const fileId = created.body.submission.files[0].id;
  assert.equal((await a.client.call(`${recordPath(id)}/files/${fileId}/download`, { method: 'POST', body: {} })).status, 200);
  // Reusing the original signed PUT can only write the same bytes again; anything else is refused.
  assert.throws(() => f.gateway.upload(f.gateway.uploads.at(-1), Buffer.from('changed')), { status: 400 });
  f.gateway.upload(f.gateway.uploads.at(-1), Buffer.from('fixture'));
  assert.equal((await a.client.call(`${recordPath(id)}/files/${fileId}/download`, { method: 'POST', body: {} })).status, 200);
  const csv = await f.owner.call(`${roundPath(item)}/csv`, { raw: true });
  assert.equal(csv.status, 200); assert.ok(csv.body.includes("'=unsafe spreadsheet formula"));
  const edited = await a.client.call(`${recordPath(id)}/edit`, { method: 'POST', body: { answers: { note: '修正说明' }, revision: completed.body.submission.revision } });
  assert.equal(edited.status, 200);
  const reviewed = await f.owner.call(`${recordPath(id)}/review`, { method: 'POST', body: { status: 'accepted', comment: '通过', revision: edited.body.submission.revision } });
  assert.equal(reviewed.status, 200);
  assert.equal((await a.client.call(recordPath(id))).body.submission.status, 'accepted');
  const listed = await f.owner.call(`${roundPath(item)}/submissions`);
  assert.equal(listed.body.progress.records, 1);
  const query = '?board=1&round=' + item.rounds[0].id;
  const combined = await f.owner.call(itemPath(item.id) + query);
  assert.equal(combined.body.initialBoard.roundId, item.rounds[0].id);
  assert.deepEqual(combined.body.initialBoard.data, listed.body);
  assert.equal((await a.client.call(itemPath(item.id) + query)).body.initialBoard, undefined);
  assert.ok(!JSON.stringify(listed.body).includes('finalObjectKey')); assert.ok(!JSON.stringify(listed.body).includes('receiptHash'));
});

test('real identity shows a public collection to a visitor and asks them to sign in to answer it', async () => {
  const f = await fixture(); const guest = f.client(); const a = await f.member('100002', '成员甲');
  const result = await create(f.owner, {
    name: '公开文件收集', visibility: 'public',
    fields: [{ id: 'file', type: 'file', label: '附件', required: true, extensions: ['txt'] }],
  });
  assert.equal(result.status, 201); const item = result.body.item;
  assert.equal((await guest.call(itemPath(item.id))).status, 200);
  assert.ok((await guest.call('/collections')).body.items.some((candidate) => candidate.id === item.id));
  const refused = await guest.call(`${roundPath(item)}/submissions`, { method: 'POST', body: { answers: {}, files: [declaredFile('file', 'public.txt', 'fixture')] } });
  assert.equal(refused.status, 401);
  const created = await a.client.call(`${roundPath(item)}/submissions`, { method: 'POST', body: { answers: {}, files: [declaredFile('file', 'public.txt', 'fixture')] } });
  assert.equal(created.status, 201);
  f.gateway.upload(f.gateway.uploads.at(-1), Buffer.from('fixture'));
  const id = created.body.submission.id;
  assert.equal((await complete(a.client, created)).status, 200);
  assert.equal((await guest.call(recordPath(id), { headers: { 'X-Receipt-Token': created.body.receiptToken } })).status, 401);
  assert.equal((await a.client.call(recordPath(id))).status, 200);
});

test('public reads accept anonymous requests and reject stale credentials while private items stay protected', async () => {
  const f = await fixture(), guest = f.client();
  const make = async (extra) => {
    const result = await create(f.owner, { name: '访问规则测试', visibility: 'public', fields: [{ id: 'note', type: 'text', label: '说明' }], ...extra });
    assert.equal(result.status, 201); return result.body.item.id;
  };
  const publicId = await make({}), privateId = await make({ visibility: 'members' }), draftId = await make({ status: 'draft' });
  const staleCookie = { Cookie: '__Host-studev_platform=' + 'A'.repeat(43) + '.' + 'B'.repeat(43) };
  const read = f.store.get; let identityReads = 0;
  f.store.get = async (key, ...args) => { if (key.startsWith('platform-v1/identity/users/')) identityReads++; return read(key, ...args); };
  assert.equal((await guest.call(itemPath(publicId), { headers: staleCookie })).body.error.code, 'TOKEN_INVALID');
  const opened = await guest.call(itemPath(publicId));
  assert.equal(opened.status, 200);
  assert.equal(opened.body.viewer, null);
  assert.equal(identityReads, 0, 'public content does not wait for owner/account/device storage');
  assert.equal((await guest.call(itemPath(privateId))).status, 404);
  assert.equal((await guest.call(itemPath(draftId))).status, 404);
  assert.equal((await guest.call('/collections/mine', { headers: staleCookie })).status, 401);
  assert.equal((await guest.call(`${itemPath(publicId)}/rounds/main/submissions`, { method: 'POST', body: { answers: {}, files: [] } })).status, 401);
  assert.equal((await guest.call(itemPath(publicId), { headers: { Authorization: 'Bearer ' + 'A'.repeat(43) } })).status, 401, 'an explicit bearer credential is still validated at the API boundary');
});

test('role promotion and suspension revoke existing sessions; admin can manage assigned collections and look up users', async () => {
  const f = await fixture(); const member = await f.member('100002', '待提升成员');
  const promoted = await f.owner.call(`/admin/users/${member.user.id}`, { method: 'POST', body: { revision: member.user.revision, role: 'admin',
    totp: f.ownerFactor(), memberships: [{ organizationId: 'student-development/operations', title: '部长' }] } });
  assert.equal(promoted.status, 200);
  assert.equal((await member.client.call('/auth/session')).status, 401);
  const login = await member.client.call('/auth/login', { method: 'POST', body: { studentId: member.user.studentId, password: f.password } });
  assert.equal(login.body.enrollmentRequired, false);
  assert.equal((await member.client.call('/collections')).status, 200);
  const createdItem = await create(member.client, { name: '管理员新建收集', status: 'draft', issuerOrganizationId: 'student-development/operations', issuerTitle: '部长', fields: [{ id: 'note', type: 'text', label: '说明' }] });
  assert.equal(createdItem.status, 201);
  assert.ok(createdItem.body.item.canManage);
  assert.equal((await create(member.client, { name: '跨组织发布', issuerOrganizationId: 'student-development/media', fields: [{ id: 'note', type: 'text', label: '说明' }] })).status, 403);
  assert.equal((await member.client.call('/admin/users')).status, 200);
  const disabled = await f.owner.call(`/admin/users/${member.user.id}`, { method: 'POST', body: { revision: promoted.body.user.revision, status: 'disabled' } });
  assert.equal(disabled.status, 200);
  assert.equal((await member.client.call('/auth/session')).status, 401);
  const ownerSession = await f.owner.call('/auth/session');
  assert.equal((await f.owner.call(`/admin/users/${ownerSession.body.user.id}`, { method: 'POST', body: { revision: ownerSession.body.user.revision, role: 'user' } })).status, 403);
});

test('student login, owner verification and submission identity preserve a private historical record', async () => {
  const f = await fixture(); const member = await f.member('100002', '同名测试成员');
  const qqLogin = await f.client().call('/auth/login', { method: 'POST', body: { qq: member.user.qq, password: f.password } });
  assert.equal(qqLogin.status, 400);
  const lowerCaseLogin = await f.client().call('/auth/login', { method: 'POST', body: { studentId: member.user.studentId.toLowerCase(), password: f.password } });
  assert.equal(lowerCaseLogin.status, 200);
  assert.equal((await f.client().call('/auth/login', { method: 'POST', body: { qq: member.user.qq, password: f.password } })).status, 400);
  const verification = await f.owner.call(`/admin/users/${member.user.id}`, { method: 'POST', body: { revision: member.user.revision, identityVerified: true } });
  assert.equal(verification.status, 200); assert.equal(verification.body.user.identityVerified, true);
  const createdItem = await create(f.owner, { name: '自动关联身份', fields: [{ id: 'note', type: 'text', label: '说明' }] });
  assert.equal(createdItem.status, 201);
  const created = await member.client.call(`${roundPath(createdItem.body.item)}/submissions`, { method: 'POST', body: { answers: { note: '无需再填姓名学号' }, files: [], submitterIdentity: { studentId: 'FORGED123', realName: '伪造身份', identityVerified: false } } });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.uploads, []);
  assert.equal(created.body.submission.status, 'submitted');
  assert.equal(created.body.submission.studentId, member.user.studentId);
  assert.equal(created.body.submission.studentName, '同名测试成员');
  assert.equal((await f.client().call(recordPath(created.body.submission.id))).status, 401);
  const changed = await f.owner.call(`/admin/users/${member.user.id}`, { method: 'POST', body: { revision: verification.body.user.revision, realName: '核对后测试姓名' } });
  assert.equal(changed.status, 200); assert.equal(changed.body.user.identityVerified, false);
  const details = await f.owner.call(recordPath(created.body.submission.id));
  assert.equal(details.body.submission.studentName, '同名测试成员');
  const csv = await f.owner.call(`${roundPath(createdItem.body.item)}/csv`, { raw: true });
  assert.equal(csv.status, 200); assert.ok(csv.body.includes('学号')); assert.ok(csv.body.includes(member.user.studentId)); assert.ok(csv.body.includes('同名测试成员')); assert.ok(!csv.body.includes('核对后测试姓名'));
  const publicForms = await f.client().call('/collections');
  assert.ok(!JSON.stringify(publicForms.body).includes(member.user.studentId));
});

async function sendSchedule(device, { account, client, ...schedule }) {
  const result = await device.call('/sync', { method: 'POST', body: { account, client, schedules: [schedule], tasks: [] } });
  if (!result.body?.schedules) return result;
  return { ...result, body: { ...result.body.schedules[schedule.term], ...(result.body.activity && { activity: result.body.activity }) } };
}

test('a confirmed sitting syncs only its time, place and comparison, with the import intact', async () => {
  const f = await fixture();
  const user = await f.member('100002', '成员甲');
  const at = '2026-12-15T10:10:00Z';
  const row = { name: '实验课', code: 'X01', campus: '仙林', location: '教2-403', date: '2026-12-16', start: '13:30', end: '15:20' };
  const slot = { date: '2026-12-26', start: '10:25', end: '12:15', campus: '仙林', location: '教2-403' };
  const confirmation = { at, slot, revision: 'personal/review/1234abcd' };
  const send = rows => sendSchedule(user.client, { client: 'web',
    account: user.user.id, term: '2026-2027-1', changes: { exams: { rows, at } }, revision: 0,
  });
  for (const bad of [{ ...confirmation, studentId: 'x' }, { ...confirmation, at: '' }, { ...confirmation, revision: 'bogus' },
    ...[{ seat: 12 }, { location: '' }, { date: '2028-01-01' }, { end: '10:00' }].map(patch => ({ ...confirmation, slot: { ...slot, ...patch } }))]) {
    assert.equal((await send([{ ...row, confirmation: bad }])).status, 400);
  }
  const chosen = { ...row, confirmation };
  assert.equal((await send([chosen, { ...row, ...slot }])).status, 400);
  assert.deepEqual((await send([chosen])).body.plan, { exams: { at, rows: [chosen] } });
});

test('a course remembers only its meeting, group and optional subject, including long teaching IDs', async () => {
  const f = await fixture();
  const user = await f.member('100002', '成员甲');
  const at = '2026-12-14T12:00:00Z';
  const row = { name: '课程', teacher: '', campus: '', location: '教1-101', weekday: 1, periods: [1, 2], weeks: [1, 3] };
  const first = { id: '0011223344556677', group: 'teaching-class/7766554433221100', code: 'M01' };
  const send = bindings => sendSchedule(user.client, { client: 'web',
    account: user.user.id, term: '2026-2027-1', revision: 0, changes: { courses: { at, rows: bindings.map((binding, i) => ({ ...row, weekday: i+1, binding })) } },
  });
  for (const bad of [{ student: 'x' }, { group: 'class/A' }, { code: [] }, { id: 'personal/lesson/32' }])
    assert.equal((await send([{ ...first, ...bad }])).status, 400);
  const bindings = [first, { ...first, group: first.group + 'AABBCDEEFF112233' }, { id: 'personal/lesson/8', group: 'personal/group/9' }];
  assert.deepEqual((await send(bindings)).body.plan.courses.rows.map(r => r.binding), bindings);
});

test('only a skipped sitting can carry a dismissed public change', async () => {
  const f = await fixture();
  const user = await f.member('100002', '成员甲');
  const row = { code: 'A', name: '实验', date: '2027-01-05', start: '08:00', end: '10:00', campus: '仙林', location: '101' };
  const id = 'personal/exam/def', revision = 'personal/review/abc';
  const send = exams => sendSchedule(user.client, { client: 'web',
    account: user.user.id, term: '2026-2027-1', changes: { exams }, revision: 0,
  });
  const exams = { rows: [], added: [row], skip: [id], dismissed: { [id]: revision } };
  for (const dismissed of [[id], { [id]: 'note' }, { other: revision }, { [id]: { revision } }])
    assert.equal((await send({ ...exams, dismissed })).status, 400);
  assert.deepEqual((await send(exams)).body.plan, { exams });
});

test('manual exams sync without a fictitious import or a class', async () => {
  const f = await fixture();
  const user = await f.member('100002', '成员甲');
  const row = { code: '', name: '口试', date: '2027-01-05', start: '08:00', end: '10:00', campus: '', location: '' };
  const send = exams => sendSchedule(user.client, { client: 'web',
    account: user.user.id, term: '2026-2027-1', changes: { exams }, revision: 0,
  });
  for (const added of [[], [row, row], [{ ...row, end: '07:30' }], [{ ...row, studentId: 'x' }]])
    assert.equal((await send({ rows: [], added })).status, 400);
  const exams = { rows: [], added: [row, { ...row, name: '面试' }] };
  assert.deepEqual((await send(exams)).body.plan, { exams });
});

test('personal schedules are explicit, scoped to account and term, and stay cleared on an old device', async () => {
  const f = await fixture();
  const a = await f.member('100002', '成员甲'), b = await f.member('100003', '成员乙');
  const request = { account: a.user.id, term: '2026-2027-1' };
  const call = (client, body = {}) => sendSchedule(client, { client: 'web', ...request, ...body });
  const plan = { exams: { at: '2026-12-14T12:00:00Z', rows: [
    { code: 'X01', name: '高等数学', date: '2027-01-05', start: '08:00', end: '10:00', campus: '仙林', location: '教1-101' },
  ] }, last: { 'teaching-class/a': { date: '2026-12-14', period: 9, name: '高等数学' } } };
  assert.equal((await call(f.client())).status, 401);
  assert.equal((await call(b.client)).status, 409);
  assert.deepEqual((await call(a.client)).body, { revision: 0, plan: null });
  for (const bad of [{ rawFile: 'data' }, { exams: { ...plan.exams, rows: [] } },
    { exams: { ...plan.exams, rows: [{ ...plan.exams.rows[0], studentId: 'id' }] } },
    { exams: { ...plan.exams, at: '2026-12-14T25:00:00Z' } },
    { exams: { ...plan.exams, added: plan.exams.rows } },
    { exams: { ...plan.exams, rows: [{ ...plan.exams.rows[0], date: '2024-12-14' }] } },
    { courses: { at: plan.exams.at, rows: ['unknown'] } }, { last: { a: { name: '课', period: 0, date: 'bad' } } }])
    assert.equal((await call(a.client, { changes: bad, revision: 0 })).status, 400);
  const first = (await call(a.client, { changes: plan, revision: 0 })).body;
  assert.deepEqual(first, { plan, revision: 1, activity: { at: first.activity.at, client: 'web', actions: ['exams', 'last'] } });
  assert.equal(new Date(first.activity.at).toISOString(), first.activity.at);
  assert.deepEqual((await call(a.client)).body.plan, plan);
  assert.equal((await call(b.client, { account: b.user.id })).body.plan, null);
  assert.equal((await call(a.client, { term: '2026-2027-2' })).body.plan, null);
  const courses = { at: plan.exams.at, rows: [{ name: '高等数学', teacher: '', campus: '', location: '教1-101', weekday: 1, periods: [1, 2], weeks: [2, 5] }] };
  const second = (await call(a.client, { client: 'windows', changes: { courses }, revision: 0 })).body;
  assert.deepEqual(second, { plan: { ...plan, courses }, revision: 2, activity: { ...second.activity, client: 'windows', actions: ['courses'] } });
  assert.deepEqual((await call(a.client, { changes: { exams: null }, revision: 2 })).body.plan, { last: plan.last, courses });
  assert.equal((await call(a.client, { changes: null, revision: 3 })).body.revision, 4);
  assert.deepEqual((await call(a.client, { changes: plan, revision: 1 })).body.conflicts, ['exams', 'last']);
  assert.equal((await call(a.client, { changes: null, revision: 1 })).status, 409);
  const prefix = 'platform-v1/personal/' + a.user.id + '/' + request.term + '/';
  // A delayed deletion after writing the clear marker cannot bring old data back.
  f.store.values.set(prefix + '00000002.json', { revision: 2, plan });
  const cleared = (await call(a.client)).body;
  assert.deepEqual(cleared, { revision: 4, plan: null, activity: { at: cleared.activity.at, client: 'web', actions: ['clear'] } });
  assert.deepEqual([...f.store.values].filter(([key]) => key.startsWith(prefix)),
    [[prefix + '00000004.json', { ...cleared, versions: { courses: 4, exams: 4, labs: 4, last: 4 } }]]);
  assert.equal((await call(a.client, { term: '2026-2034-1' })).status, 400);
});

test('one exchange follows the account across terms without copying a personal record to a different term', async () => {
  const f = await fixture();
  const { user, client } = await f.member('100002', '成员甲');
  const send = async (schedule, payload) => client.call('/sync', { method: 'POST', body: {
    account: user.id, client: 'android', tasks: [], schedules: [schedule], ...payload,
  } });
  const term = '2026-2027-1', modified = '2026-12-15T09:00:00Z';
  const changes = { last: { group: { date: '2026-12-15', name: '实验', period: 5 } } };
  const tasks = [{ id: 't1', title: '复习', modified }], settings = { class: { modified, value: 'B240402' } };
  const payload = { tasks, settings };
  assert.equal((await send({ term, changes: { raw: 'invalid' }, revision: 0 }, payload)).status, 400);
  assert.deepEqual((await send({ term })).body, { tasks: [], settings: {}, known: { tasks: 0, settings: 0 }, schedules: { [term]: { revision: 0, plan: null } } });
  const body = (await send({ term, changes, revision: 0 }, payload)).body;
  assert.deepEqual(body.activity.actions, ['tasks', 'class', 'last']);
  assert.deepEqual((await send({ term }, { client: 'web' })).body, body);
  const second = (await send({ term: '2026-2027-2' })).body;
  assert.deepEqual(second.schedules['2026-2027-2'], { revision: 0, plan: null });
  assert.deepEqual(second.tasks, tasks);
  assert.deepEqual(second.settings, settings);
  assert.deepEqual((await send({ term }, { client: 'windows' })).body, body);
});

test('one school year validates before writes, merges per term, and retries a partial conflict without bumping revisions', async () => {
  const { user, client } = await (await fixture()).member('100002', '成员甲');
  const send = schedules => client.call('/sync', { method: 'POST', body: { account: user.id, client: 'web', tasks: [], schedules } });
  const one = '2026-2027-1', two = '2026-2027-2';
  const write = (term, period, revision = 0) => ({ term, revision, changes: {
    last: { course: { date: term === one ? '2026-12-15' : '2027-03-09', name: '实验', period } },
  } });
  const all = [{ term: one }, { term: two }];
  assert.equal((await send([write(one, 1), write(one, 2)])).status, 400);
  assert.equal((await send([write(one, 1), { term: two, revision: 0, changes: { raw: 'invalid' } }])).status, 400);
  assert.equal((await send(all)).body.schedules[one].revision, 0);
  const seed = (await send([write(one, 1), write(two, 2)])).body;
  assert.deepEqual(seed.activity.actions, ['last']);
  assert.deepEqual(seed.schedules[one], { revision: 1, plan: write(one, 1).changes });
  assert.deepEqual(seed.schedules[two], { revision: 1, plan: write(two, 2).changes });
  const edits = [write(two, 4, 1), write(one, 3)];
  const changed = (await send(edits)).body;
  assert.deepEqual(changed.schedules[one].conflicts, ['last']);
  assert.deepEqual(changed.schedules[two], { revision: 2, plan: write(two, 4).changes });
  assert.deepEqual((await send(edits)).body, changed);
  assert.equal((await send([write(one, 2, 1), { term: two, changes: null, revision: 1 }])).status, 409);
  const cleared = (await send([{ term: two, changes: null, revision: 2 }, { term: one }])).body;
  assert.deepEqual(cleared.schedules[one], seed.schedules[one]);
  assert.deepEqual(cleared.schedules[two], { revision: 3, plan: null });
});

test('sync receipts describe a committed change, never a read, retry, machine name or another account', async () => {
  const f = await fixture();
  const a = await f.member('100002', '成员甲'), b = await f.member('100003', '成员乙');
  const sync = async (user, body) => user.client.call('/sync', { method: 'POST', body: { tasks: [], client: 'web', account: user.user.id, ...body } });
  assert.equal((await sync(a, { client: 'my-laptop-name' })).status, 400);
  assert.equal((await sync(a, {})).body.activity, undefined);
  const settings = { timetable: { value: { custom: [] }, modified: '2026-12-15T09:00:00Z' } };
  const tasks = [{ id: 'one', title: '复习', modified: '2026-12-15T09:25:00Z' }];
  const edit = (await sync(a, { client: 'android', tasks, settings })).body;
  assert.deepEqual(edit.activity, { client: 'android', at: edit.activity.at, actions: ['tasks', 'timetable'] });
  assert.equal(new Date(edit.activity.at).toISOString(), edit.activity.at);
  assert.deepEqual((await sync(a, { settings, tasks, known: edit.known })).body, edit);
  assert.deepEqual((await sync(a, {})).body.activity, edit.activity);
  assert.equal((await sync(b, {})).body.activity, undefined);
});

test('independent edits merge, a lost acknowledgement is idempotent, an overlap needs an explicit choice', async () => {
  const f = await fixture();
  const a = await f.member('100002', '成员甲');
  const call = async body => sendSchedule(a.client, {
    account: a.user.id, term: '2026-2027-1', revision: 0, client: 'android', ...body,
  });
  const at = '2026-12-15T11:14:05Z';
  const row = { code: 'A', name: '实验', date: '2027-01-05', start: '08:00', end: '10:00', campus: '仙林', location: '101' };
  const exams = { at, rows: [row] };
  const last = { group: { name: '实验', date: '2026-12-18', period: 3 } };
  assert.equal((await call({ client: 'bad', changes: { exams } })).status, 400);
  const phone = (await call({ changes: { exams } })).body;
  assert.equal(phone.revision, 1);
  assert.deepEqual(phone.activity, { at: phone.activity.at, client: 'android', actions: ['exams'] });
  const same = { rows: [{ name: row.name, ...row }], at, skip: [], dismissed: {}, added: [] };
  assert.deepEqual((await call({ client: 'windows', changes: { exams: same } })).body, phone);
  const different = { at, rows: [{ ...row, date: '2027-01-06' }] };
  const stopped = (await call({ client: 'windows', changes: { exams: different, last } })).body;
  assert.deepEqual(stopped, { ...phone, conflicts: ['exams'] });
  assert.deepEqual((await call({})).body, phone);
  const tablet = (await call({ client: 'web', changes: { last } })).body;
  assert.deepEqual(tablet.plan, { last, exams });
  assert.equal(tablet.revision, 2);
  assert.deepEqual(tablet.activity.actions, ['last']);
  const chosen = (await call({ client: 'windows', revision: stopped.revision, changes: { exams: different } })).body;
  assert.equal(chosen.revision, 3);
  assert.deepEqual(chosen.plan, { last, exams: different });
  assert.deepEqual(chosen.activity, { client: 'windows', at: chosen.activity.at, actions: ['exams'] });
  assert.deepEqual((await call({ revision: 2, changes: { exams } })).body, { ...chosen, conflicts: ['exams'] });
  assert.equal((await call({ revision: 2, changes: null })).status, 409);
  assert.deepEqual((await call({})).body, chosen);
  const clear = (await call({ revision: 3, changes: null })).body;
  assert.deepEqual(clear.activity.actions, ['clear']);
  assert.deepEqual((await call({ revision: 3, changes: { last } })).body, { ...clear, conflicts: ['last'] });
  assert.deepEqual((await call({ revision: 4, changes: null })).body, clear);
});

test('tasks sync per person: the later change of a task wins, a deletion travels, and nobody else sees them', async () => {
  const f = await fixture(); const a = await f.member('100002', '成员甲'), b = await f.member('100003', '成员乙');
  assert.equal((await f.client().call('/sync', { method: 'POST', body: { client: 'web', tasks: [] } })).status, 401);
  const first = { id: 't1', title: '交报告', modified: '2026-11-13T01:00:00.000Z', due: { date: '2026-11-14' } };
  const phone = await a.client.call('/sync', { method: 'POST', body: { client: 'web', tasks: [first, { id: 't2', title: '复习', modified: '2026-11-13T01:00:00.000Z' }] } });
  assert.equal(phone.status, 200); assert.deepEqual(phone.body.tasks.map((task) => task.id), ['t1', 't2']);
  // The laptop knew an older t1 and a newer t2, deleted.
  const laptop = await a.client.call('/sync', { method: 'POST', body: { client: 'web', tasks: [{ ...first, title: '旧标题', modified: '2026-11-13T00:00:00.000Z' }, { id: 't2', title: '复习', modified: '2026-11-13T02:00:00.000Z', deleted: true }] } });
  assert.equal(laptop.status, 200);
  assert.equal(laptop.body.tasks.find((task) => task.id === 't1').title, '交报告');
  assert.equal(laptop.body.tasks.find((task) => task.id === 't2').deleted, true);
  assert.deepEqual((await a.client.call('/sync', { method: 'POST', body: { client: 'web', tasks: [] } })).body.tasks, laptop.body.tasks);
  assert.deepEqual((await b.client.call('/sync', { method: 'POST', body: { client: 'web', tasks: [] } })).body.tasks, []);
  for (const tasks of [[{ id: 't1' }], [first, first], 'x', [{ ...first, note: 'x'.repeat(9000) }]]) assert.ok([400, 413].includes((await a.client.call('/sync', { method: 'POST', body: { client: 'web', tasks } })).status));
});

test('settings sync per account, preserve independent choices and clears, and reject AI storage', async () => {
  const f = await fixture(); const a = await f.member('100002', '成员甲'), b = await f.member('100003', '成员乙');
  const part = (value, hour) => ({ value, modified: `2026-11-13T0${hour}:00:00.000Z` });
  const phone = await a.client.call('/sync', { method: 'POST', body: { client: 'web', tasks: [], settings: { class: part('B240402', 1), labs: part({ skip: ['lab-1'] }, 1), examReminders: part([], 1) } } });
  assert.equal(phone.status, 200);
  const laptop = await a.client.call('/sync', { method: 'POST', body: { client: 'web', tasks: [], settings: { class: part('B240403', 0), labs: part(null, 2), events: part({ 'lab-1': { avoid: 'allow', layer: 10 } }, 2) } } });
  assert.equal(laptop.status, 200);
  assert.deepEqual(laptop.body.settings, { class: part('B240402', 1), labs: part(null, 2), examReminders: part([], 1), events: part({ 'lab-1': { avoid: 'allow', layer: 10 } }, 2) });
  assert.deepEqual((await a.client.call('/sync', { method: 'POST', body: { client: 'web', tasks: [], settings: phone.body.settings } })).body.settings, laptop.body.settings);
  assert.deepEqual((await b.client.call('/sync', { method: 'POST', body: { client: 'web', tasks: [], settings: {} } })).body.settings, {});
  // Installed 5.3 clients send tasks and settings without a device label.
  const sent = { tasks: [{ id: 'one', modified: '2026-12-15', title: '完成报告' }], settings: {
    memory: part({ on: false, text: 'never-store-this' }, 3), appearance: part('dark', 3),
  } };
  const previous = await a.client.call('/sync', { method: 'POST', body: sent });
  assert.equal(previous.status, 200);
  assert.deepEqual(previous.body.activity, { at: previous.body.activity.at, actions: ['tasks'] });
  assert.deepEqual(previous.body.settings, laptop.body.settings);
  assert.deepEqual(previous.body.tasks, sent.tasks);
  assert.equal(JSON.stringify([...f.store.values.values()]).includes('never-store-this'), false);
  const read = await a.client.call('/sync', { method: 'POST', body: { client: 'android', tasks: [] } });
  assert.deepEqual(read.body.activity, previous.body.activity);
  assert.deepEqual(read.body.tasks, sent.tasks);
  assert.equal((await a.client.call('/sync', { method: 'POST', body: { ...sent, client: 'other' } })).status, 400);
  const stale = await b.client.call('/sync', { method: 'POST', body: { client: 'web', ...sent, account: a.user.id } });
  assert.equal(stale.status, 409);
  assert.deepEqual((await b.client.call('/sync', { method: 'POST', body: { client: 'web', account: b.user.id, tasks: [] } })).body.tasks, []);
  for (const section of ['ai', 'chats', 'key', 'theme']) assert.equal((await a.client.call('/sync', { method: 'POST', body: { client: 'web', tasks: [], settings: { [section]: part('private', 3) } } })).status, 400);
});

