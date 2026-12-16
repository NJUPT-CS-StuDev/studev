export type Role = 'owner' | 'admin' | 'user';
export interface MemberProfile { id: string; nickname: string; signature: string; avatarUrl: string; }
export interface MemberPage { items: MemberProfile[]; total: number; offset: number; limit: number; }
export interface OrganizationNode {
    id: string;
    name: string;
    parentId: string | null;
    kind: 'club' | 'academic' | 'other';
    publicRoster: boolean;
    order: number;
    titles: string[];
    depth: number;
    fullName: string;
}
export interface Membership {
    organizationId: string;
    organizationName: string;
    title: string;
    overseesOrganizationId: string;
    position: string;
    order: number;
    startsOn?: string;
    endsBefore?: string;
}
export interface AcademicYear { id: string; startsOn: string; endsBefore: string; }
export interface User {
    id: string;
    qq: string;
    avatarUrl?: string;
    nickname: string;
    studentId:string;
    realName:string;
    identityVerified:boolean;
    profileComplete:boolean;
    memberships: Membership[];
    signature?: string;
    email: string;
    emailVerified: boolean;
    role: Role;
    status: 'active' | 'disabled' | 'pending';
    revision: number;
    totpEnabled: boolean;
    mustChangePassword: boolean;
}
export interface Session {
    user: User;
    csrfToken: string;
    mfaVerified: boolean;
    enrollmentRequired?: boolean;
    passwordChangeRequired?: boolean;
    mfaRequired?: boolean;
    profileRequired?:boolean;
}
import { forget, keep, owner, recall, stamp } from './replica';
import product from '../../product.json';
export class PlatformError extends Error {
    constructor(message: string, public status = 0, public code = '') { super(message); this.name = 'PlatformError'; }
}
let currentSession: Session | null = null;
let sessionRequest: Promise<Session | null> | null = null;
export const roleLabels = { owner: '站长', admin: '管理员', user: '用户' } satisfies Record<Role, string>;
export const labels: Record<string, string> = { ...roleLabels, active: '启用', disabled: '停用', pending: '待注册' };
function extractQq(user: { qq?: string; avatarUrl?: string }): string {
    if (user.qq && /^[1-9]\d{4,11}$/.test(user.qq.trim())) return user.qq.trim();
    const match = user.avatarUrl?.match(/[?&]nk=([1-9]\d{4,11})\b/);
    return match?.[1] ?? '';
}
export function avatarUrl(user: { qq?: string; avatarUrl?: string }, size: 0 | 100 | 140 | 640 = 640, cacheBust = ''): string {
    const qq = extractQq(user);
    if (qq) {
        const suffix = cacheBust ? `&t=${encodeURIComponent(cacheBust)}` : '';
        return `https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(qq)}&s=${size}${suffix}`;
    }
    return user.avatarUrl || '';
}
function avatarFallbackDataUri(label: string): string {
    const ch = ([...new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(label.trim())][0]?.segment || 'S').toUpperCase().replace(/[<>&"']/g, '');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#e8f0fe"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#1a73e8" font-family="sans-serif" font-size="28" font-weight="600">${ch}</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
export function avatarImg(
    user: { qq?: string; realName?: string; nickname?: string; studentId?: string; avatarUrl?: string },
    opts: { size?: 0 | 100 | 140 | 640; width?: number; height?: number; className?: string; lazy?: boolean; cacheBust?: string } = {}
): HTMLImageElement {
    const { size = 140, width = 42, height = width, className = '', lazy = false, cacheBust = '' } = opts;
    const img = document.createElement('img');
    if (className) img.className = className;
    const label = user.realName || user.nickname || user.studentId || user.qq || 'StuDev';
    img.alt = `${label}的头像`;
    img.width = width;
    img.height = height;
    if (lazy) img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    const qq = extractQq(user);
    if (qq) {
        const suffix = cacheBust ? `&t=${encodeURIComponent(cacheBust)}` : '';
        if (size === 0) {
            img.src = `https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(qq)}&s=0${suffix}`;
            img.srcset = `https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(qq)}&s=640${suffix} 1x, https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(qq)}&s=0${suffix} 2x`;
        } else if (size === 140 || size === 100) {
            img.src = `https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(qq)}&s=${size}${suffix}`;
            img.srcset = `https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(qq)}&s=${size}${suffix} 1x, https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(qq)}&s=640${suffix} 2x`;
        } else {
            img.src = `https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(qq)}&s=640${suffix}`;
        }
        let step = 0;
        img.addEventListener('error', () => {
            step++;
            img.removeAttribute('srcset');
            if (step === 1) {
                img.src = `https://q2.qlogo.cn/headimg_dl?dst_uin=${encodeURIComponent(qq)}&spec=${size === 0 ? 640 : size}`;
            } else if (step === 2) {
                img.src = `https://qlogo4.store.qq.com/qzone/${encodeURIComponent(qq)}/${encodeURIComponent(qq)}/640`;
            } else {
                img.src = avatarFallbackDataUri(label);
            }
        });
    } else {
        img.src = user.avatarUrl || avatarFallbackDataUri(label);
        img.addEventListener('error', () => { img.src = avatarFallbackDataUri(label); }, { once: true });
    }
    return img;
}
export function q<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T { const value = root.querySelector<T>(selector); if (!value)
    throw new Error(`页面组件缺失：${selector}`); return value; }
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] { const node = document.createElement(tag); if (text !== undefined)
    node.textContent = text; if (className)
    node.className = className; return node; }
/** Nickname worth showing: non-empty and different from real name / student ID / QQ. */
export function nicknameOf(user: { nickname?: string; realName?: string; studentId?: string; qq?: string }): string {
    const nick = (user.nickname || '').trim();
    return !nick || nick === user.realName || nick === user.studentId || nick === user.qq ? '' : nick;
}
/** Real name as the primary label, with a distinct nickname appended in a muted span: “测试同学 自选昵称”. */
export function nameNode<K extends keyof HTMLElementTagNameMap>(tag: K, user: { nickname?: string; realName?: string; studentId?: string; qq?: string }, className?: string): HTMLElementTagNameMap[K] {
    const node = el(tag, user.realName || user.nickname || user.studentId || user.qq || '', className);
    const nick = user.realName ? nicknameOf(user) : '';
    if (nick) node.append(el('span', nick, 'p-nick'));
    return node;
}
export function button(text: string, fn: () => void | Promise<void>, style = 'secondary small'): HTMLButtonElement {
    const b = el('button', text, `p-button ${style}`);
    b.type = 'button';
    b.addEventListener('click', async () => {
        const result = fn();
        if (result instanceof Promise) {
            b.disabled = true;
            try { await result; }
            finally { b.disabled = false; }
        }
    });
    return b;
}
export function link(text: string, href: string, style = 'secondary'): HTMLAnchorElement { const a = el('a', text, `p-button ${style}`); a.href = href; return a; }
export function checkPassword(form: HTMLFormElement) {
    const confirmation = form.querySelector<HTMLInputElement>('input[data-confirm-for]');
    if (!confirmation || confirmation.value === q<HTMLInputElement>('#' + confirmation.dataset.confirmFor, form).value) return true;
    confirmation.setCustomValidity('两次输入的密码不一致。');
    confirmation.reportValidity();
    confirmation.setCustomValidity('');
    return false;
}

export function passwordError(error: unknown, input: HTMLInputElement, status: HTMLElement) {
    if (error instanceof PlatformError && error.code === 'PASSWORD_POLICY') {
        message(status);
        input.setCustomValidity(error.message);
        input.reportValidity();
        input.setCustomValidity('');
    } else message(status, errorText(error), 'error');
}

export function initPasswordToggles(root: Document | HTMLElement = document) {
    const eyeIcon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
    const eyeOffIcon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
    root.querySelectorAll<HTMLButtonElement>('[data-toggle-password]').forEach(button => {
        const input = button.closest('.p-password-wrap')?.querySelector('input');
        if (!input) return;
        const reveal = (show: boolean) => {
            input.type = show ? 'text' : 'password';
            button.innerHTML = show ? eyeOffIcon : eyeIcon;
            button.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
        };
        reveal(false);
        button.addEventListener('click', () => reveal(input.type === 'password'));
        input.form?.addEventListener('reset', () => reveal(false));
    });
}
export function pill(state: string): HTMLElement { const n = el('span', labels[state] || state, 'p-pill'); n.dataset.state = state; return n; }
export function message(node: HTMLElement, text = '', kind = 'info') { node.textContent = text; node.dataset.kind = kind; node.hidden = !text; }
export function errorText(error: unknown): string { return error instanceof Error ? error.message : '操作未完成，请稍后重试。'; }
function browserDevice() {
    let deviceId = localStorage.getItem('studev_device_id');
    if (!deviceId) { deviceId = crypto.randomUUID(); localStorage.setItem('studev_device_id', deviceId); }
    const agent = navigator.userAgent;
    const browser = agent.includes('Edg/') ? 'Edge' : agent.includes('Firefox/') ? 'Firefox' : agent.includes('Chrome/') ? 'Chrome' : '浏览器';
    const system = agent.includes('Android') ? 'Android' : /iPhone|iPad/.test(agent) ? 'iOS' : agent.includes('Windows') ? 'Windows' : agent.includes('Mac') ? 'macOS' : 'Linux';
    return { deviceId, deviceName: `${system} · ${browser}` };
}
type PlatformStartup = { path: string; request: Promise<{ generation: string | null; response: Promise<Response | null> } | null> };
declare global { interface Window { studevPlatformStartup?: PlatformStartup } }

let collectionProof: { generation: string | null; csrfToken: string } | undefined;
export function collectionAuthorized() {
    return collectionProof && localStorage.getItem('studev_session_generation') === collectionProof.generation;
}

async function platformStartup(path: string, generation: string | null, credentials: RequestCredentials) {
    if (typeof window === 'undefined') return null;
    const entry = window.studevPlatformStartup;
    if (credentials !== 'same-origin' || entry?.path !== path) return null;
    delete window.studevPlatformStartup;
    const initial = await entry.request;
    const response = initial?.generation === generation ? await initial.response : null;
    return localStorage.getItem('studev_session_generation') === generation ? response : null;
}

let refreshRequest: Promise<void> | null = null;
const foregroundRenewal = 'studev_session_foreground_renewal';
const renewedAt = 'studev_session_renewed_at';
/**
 * A web credential lasts as long as its session's idle window, so no read waits for a rotation. Using the site moves
 * that window forward: the first request of a page in use, at most once a day, renews it before going.
 */
const renewalDue = () => Boolean(localStorage.getItem(foregroundRenewal)) || !(Date.now() - Number(localStorage.getItem(renewedAt)) < 86_400_000);
const pageInUse = () => typeof document === 'undefined' || (document.visibilityState === 'visible' && document.hasFocus());
async function refreshCookieSession(generation: string | null, foreground: boolean) {
    refreshRequest ||= navigator.locks.request('studev-session-refresh', async () => {
        // Other tabs may have rotated the HttpOnly ticket while we waited.
        if (localStorage.getItem('studev_session_generation') !== generation) return;
        // Asking again with the same ticket gets the same successor, so a lost answer or a closed tab keeps the cookie
        // for the next try. Only the server refusing it signs this browser out.
        const extend = foreground && pageInUse();
        let renewed: { csrfToken: string };
        try { renewed = await api('/auth/refresh', { ...browserDevice(), foreground: extend }); }
        catch (error) {
            if (error instanceof PlatformError && error.status === 401) localStorage.removeItem('studev_session_generation');
            throw error;
        }
        const nextGeneration = crypto.randomUUID();
        localStorage.setItem('studev_session_generation', nextGeneration);
        if (collectionProof?.generation === generation) collectionProof = { generation: nextGeneration, csrfToken: renewed.csrfToken };
        if (extend) { localStorage.removeItem(foregroundRenewal); localStorage.setItem(renewedAt, String(Date.now())); }
        else localStorage.setItem(foregroundRenewal, '1');
    }).finally(() => { refreshRequest = null; });
    return refreshRequest;
}
/** Requests that change nothing this device keeps a copy of: the ticket renewal, a download link, and campus sync,
 *  whose tasks and settings have their own local store. */
const unreplicated = (path: string) => path === '/auth/refresh' || path === '/sync' || path.endsWith('/download');
export async function api<T>(path: string, body?: unknown, options: RequestInit = {}, retry = true): Promise<T> { if (!path.startsWith('/') || path.startsWith('//'))
    throw new PlatformError('请求路径无效。'); let response: Response; let generation: string | null;
    const publicCollectionRead = body === undefined && (!options.method || options.method === 'GET') &&
        /^\/collections(?:\/items\/[A-Za-z0-9_-]+)?$/.test(path.split('?', 1)[0]!);
    const foreground = path !== '/auth/logout' && pageInUse();
    const sessionRequest = !['/auth/login', '/auth/register', '/auth/config', '/auth/refresh'].includes(path);
    let credentials = options.credentials ?? 'same-origin';
    try {
    if (path === '/auth/login') body = { ...(body as object), ...browserDevice() };
    generation = credentials === 'omit' ? null : localStorage.getItem('studev_session_generation');
    // The credential is still good while its renewal is due, so a renewal that did not get through leaves it due and
    // the request goes on with the credential it has.
    if (retry && sessionRequest && generation && foreground && renewalDue()) {
        try { await refreshCookieSession(generation, true); }
        catch (error) {
            if (!(error instanceof PlatformError && error.status === 401)) return api<T>(path, body, options, false);
            if (publicCollectionRead) return api<T>(path, body, { ...options, credentials: 'omit' }, false);
            throw error;
        }
        return api<T>(path, body, options, false);
    }
    const startupRead = body === undefined && (!options.method || options.method === 'GET');
    const csrfToken = path.startsWith('/collections') && collectionAuthorized() ? collectionProof?.csrfToken : currentSession?.csrfToken;
    response = (startupRead && retry ? await platformStartup(path, generation, credentials) : null) ?? await fetch(`/api/platform${path}`, { ...options, method: options.method || (body === undefined ? 'GET' : 'POST'), credentials, cache: 'no-store', headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(body !== undefined && csrfToken ? { 'X-CSRF-Token': csrfToken } : {}), ...options.headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
catch (error) {
    if (error instanceof PlatformError) throw error;
    throw new PlatformError('网络连接中断，请检查网络后重试。', 0, 'NETWORK_ERROR');
} let data: unknown; try {
    data = await response.json();
}
catch {
    throw new PlatformError('服务暂时无法响应，请稍后重试。', response.status);
} if (!response.ok) {
    const e = data as {
        error?: {
            message?: string;
            code?: string;
        };
    };
    // A rejected password or verification code is an answer, not an expired
    // session. Rotating and repeating it adds a round trip and can spend a code.
    const expiredSession = response.status === 401 && ['TOKEN_INVALID', 'AUTH_REQUIRED'].includes(e.error?.code || '');
    if (expiredSession && retry && generation && !['/auth/login', '/auth/register', '/auth/refresh'].includes(path)) {
        try { await refreshCookieSession(generation, foreground); }
        catch (error) {
            if (publicCollectionRead && error instanceof PlatformError && error.status === 401) {
                return api<T>(path, body, { ...options, credentials: 'omit' }, false);
            }
            throw error;
        }
        return api<T>(path, body, options, false);
    }
    if (expiredSession && publicCollectionRead && credentials !== 'omit') return api<T>(path, body, { ...options, credentials: 'omit' }, false);
    throw new PlatformError(e.error?.message || '操作未完成，请稍后重试。', response.status, e.error?.code);
} if (publicCollectionRead && credentials !== 'omit' && generation === localStorage.getItem('studev_session_generation')) {
    const csrfToken = response.headers.get('x-csrf-token');
    collectionProof = csrfToken ? { generation, csrfToken } : undefined;
} if (!(body === undefined && (!options.method || options.method === 'GET')) && !unreplicated(path)) forget();
if (path === '/auth/login' || path === '/auth/logout') {
    collectionProof = undefined;
    localStorage.removeItem(foregroundRenewal);
    if (path === '/auth/login') { localStorage.setItem('studev_session_generation', crypto.randomUUID()); localStorage.setItem(renewedAt, String(Date.now())); }
    else { localStorage.removeItem('studev_session_generation'); localStorage.removeItem(renewedAt); }
}
return data as T; }
/**
 * A read shown from this device's copy at once, when there is one, and again with the server's answer when that
 * differs. `at` is when the shown answer left the server, so clocks derived from it stay right for an old copy.
 * Resolves once something is shown. An answer that the copy is no longer readable drops the copy and reloads the page.
 */
export async function read<T>(path: string, apply: (data: T, at: number) => void, signal?: AbortSignal): Promise<void> {
    const since = stamp();
    const account = owner();
    const key = account + '\n' + path;
    const kept = await recall(key);
    if (account !== owner()) return;
    const fresh = api<T>(path, undefined, { signal }).then(data => {
        if (account !== owner()) return;
        const text = JSON.stringify(data);
        const at = keep(key, text, since)?.at ?? Date.now();
        if (!signal?.aborted && text !== kept?.text) apply(data, at);
    });
    if (!kept) return fresh;
    if (!signal?.aborted) apply(JSON.parse(kept.text) as T, kept.at);
    fresh.catch(error => {
        if (account !== owner() || signal?.aborted || !(error instanceof PlatformError) || ![401, 403, 404].includes(error.status)) return;
        forget();
        location.reload();
    });
}
let requestProof: { generation: string; until: number } | undefined;
const sessionKey = () => `${owner()}\n/auth/session`;
function rememberSession(value: Session | null) {
    currentSession = value;
    requestProof = undefined;
    try {
        const generation = localStorage.getItem('studev_session_generation');
        if (value && generation) requestProof = { generation, until: performance.now() + 8_000 };
        if (value?.user) localStorage.setItem('studev_auth_user', JSON.stringify({
            id: value.user.id, nickname: value.user.nickname, role: value.user.role || 'user',
            qq: value.user.qq, verifiedAt: Date.now(),
        }));
        else localStorage.removeItem('studev_auth_user');
        window.dispatchEvent(new Event('studev:account'));
    } catch {}
    if (value) keep(sessionKey(), JSON.stringify(value), stamp());
    else forget();
}
/** What decides which page someone may see. A copy that differs from the server here sends the page back through the gate. */
const access = (value: Session | null) => JSON.stringify(value && [value.user.id, value.user.role, value.user.status, value.mfaVerified,
    Boolean(value.enrollmentRequired), Boolean(value.passwordChangeRequired), Boolean(value.mfaRequired), Boolean(value.profileRequired)]);

/** Asks the server. Reading the session also renews it when its short-lived pass has run out. */
export function confirmedSession(): Promise<Session | null> {
    // Share the in-flight session lookup across components on the same page.
    const account = owner();
    sessionRequest ||= api<Session>('/auth/session').then(value => value, error => {
        if (error instanceof PlatformError && error.status === 401) return null;
        throw error;
    }).then(value => {
        if (account !== owner()) return null;
        rememberSession(value);
        return value;
    }).finally(() => { sessionRequest = null; });
    return sessionRequest;
}
/** The session this device knows, at once when it has one; the server's answer follows in the background. */
async function loadSession(): Promise<Session | null> {
    const key = sessionKey();
    if (currentSession && currentSession.user.id !== owner()) currentSession = null;
    const kept = currentSession ? undefined : await recall(key);
    if (key !== sessionKey()) return null;
    const shown = currentSession ?? (kept ? JSON.parse(kept.text) as Session : undefined);
    const confirmed = confirmedSession();
    if (!shown) return confirmed;
    currentSession ??= shown;
    confirmed.then(value => { if (access(value) !== access(shown)) location.reload(); }, () => { /* Offline: the copy stands. */ });
    return shown;
}
function sessionForPage(required: boolean, staff: boolean): Session | null {
    if (required && !currentSession) {
    location.replace(`/login/?next=${encodeURIComponent(location.pathname + location.search)}`);
    return null;
} if (currentSession&&!['/account/','/login/'].includes(location.pathname)&&(currentSession.profileRequired||currentSession.passwordChangeRequired||currentSession.enrollmentRequired||currentSession.mfaRequired)) {
    location.replace('/account/?setup=1');
    return null;
} if (staff && currentSession) {
    if (currentSession.user.role === 'user')
        throw new PlatformError('只有管理员可以进入管理后台。', 403);
    if ((currentSession.user.role === 'owner' && !currentSession.mfaVerified) || currentSession.mfaRequired || currentSession.enrollmentRequired || currentSession.passwordChangeRequired || currentSession.profileRequired) {
        location.replace('/account/?setup=1');
        return null;
    }
} return currentSession; }
export function acceptSession(value: Session | null, required = false): Session | null {
    rememberSession(value);
    return sessionForPage(required, false);
}
export async function session(required = false, staff = false): Promise<Session | null> {
    await loadSession();
    return sessionForPage(required, staff);
}
/** Reuse the page's recent CSRF proof. The requested operation still authenticates on the server. */
export async function requestSession(): Promise<Session | null> {
    if (requestProof && performance.now() < requestProof.until &&
        localStorage.getItem('studev_session_generation') === requestProof.generation && !renewalDue()) {
        return sessionForPage(false, false);
    }
    await confirmedSession();
    return sessionForPage(false, false);
}
export function safeNext(raw: string | null): string { if (!raw || !raw.startsWith('/') || raw.startsWith('//') || /[\\\x00-\x20]/.test(raw))
    return '/forms/'; try {
    const u = new URL(raw, location.origin);
    return u.origin === location.origin && !['/login/', '/login'].includes(u.pathname) ? u.pathname + u.search + u.hash : '/forms/';
}
catch {
    return '/forms/';
} }
export function formatTime(value?: string) { if (!value)
    return '—'; const date = new Date(value); return Number.isNaN(date.valueOf()) ? '—' : new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(date); }
export function bytes(value: number) { return value < 1024 ? `${value} B` : value < 1048576 ? `${(value / 1024).toFixed(1)} KB` : `${(value / 1048576).toFixed(1).replace(/\.0$/, '')} MB`; }
export async function copy(text: string, status?: HTMLElement, label?: string) { try {
    await navigator.clipboard.writeText(text);
    if (status)
        message(status, label ? `已复制${label}。` : '已复制。', 'success');
}
catch {
    if (status)
        message(status, '浏览器未允许复制，请手动选择并复制。', 'error');
} }
export async function busy<T>(b: HTMLButtonElement, fn: () => Promise<T>, pendingText = '请稍候…'): Promise<T> { const original = b.textContent; b.disabled = true; b.setAttribute('aria-busy', 'true'); b.textContent = pendingText; try {
    return await fn();
}
finally {
    b.disabled = false;
    b.removeAttribute('aria-busy');
    b.textContent = original;
} }
export function empty(title: string, description = '') { const box = el('div', undefined, 'p-empty'); box.append(el('h2', title)); if (description) box.append(el('p', description)); return box; }
/** Signed storage addresses point only at the object stores product.json names. */
const storageOrigins = new Set(Object.values(product.storage.stores).map(store => new URL(store.endpoint).origin));
export function safeStorageUrl(raw: string): string { const url = new URL(raw); if (!storageOrigins.has(url.origin) || url.username || url.password)
    throw new PlatformError('文件地址无法验证，请联系管理员。'); return url.href; }
export function saveBlob(blob: Blob, name: string) { const url = URL.createObjectURL(blob); const a = el('a'); a.href = url; a.download = name.replace(/[\\/\x00-\x1f]/g, '_'); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
export type StorageDownload = { url: string; headers: Record<string, string> };
export async function fetchStorageDownload(download: StorageDownload, signal?: AbortSignal): Promise<Response> {
    let response: Response;
    try {
        response = await fetch(safeStorageUrl(download.url), { headers: download.headers, signal, credentials: 'omit', cache: 'no-store', redirect: 'error' });
    } catch {
        throw new PlatformError('文件下载连接失败，请重新点击下载。');
    }
    if (!response.ok) throw new PlatformError('下载链接已过期或文件已变化，请重新点击下载。');
    return response;
}
