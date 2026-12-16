import { api, avatarImg, busy, checkPassword, passwordError, el, errorText, initPasswordToggles, message, q, safeNext, type Session } from './api';
const status = q<HTMLElement>('[data-auth-status]');
const login = q<HTMLFormElement>('[data-login-form]');
const register = q<HTMLFormElement>('[data-register-form]');
let mfaStudentId = '';
let authRevision = 0;
function resetLoginFactor() {
    authRevision++;
    mfaStudentId = '';
    const input = q<HTMLInputElement>('#login-totp');
    input.value = '';
    input.required = false;
    q('[data-login-totp]').hidden = true;
}
function authTitle(title: string) {
    q('[data-auth-title]').textContent = title;
    document.title = title + ' — StuDev';
}
function showTab(name: string) {
    resetLoginFactor();
    login.hidden = name !== 'login';
    register.hidden = name !== 'register';
    for (const tab of authTabs) {
        const selected = tab.dataset.authTab === name;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
        if (selected) authTitle(tab.textContent!.trim());
    }
    message(status);
}
const authTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-auth-tab]'));
for (const tab of authTabs) {
    tab.addEventListener('click', () => showTab(tab.dataset.authTab!));
    tab.addEventListener('keydown', event => {
        if (event.altKey || event.metaKey || event.ctrlKey || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const index = event.key === 'Home' ? 0 : event.key === 'End' ? authTabs.length - 1
            : (authTabs.indexOf(tab) + (event.key === 'ArrowRight' ? 1 : -1) + authTabs.length) % authTabs.length;
        authTabs[index]!.click();
        authTabs[index]!.focus();
    });
}
showTab(new URLSearchParams(location.search).get('tab') === 'register' ? 'register' : 'login');
q<HTMLInputElement>('#login-student-id').addEventListener('input', resetLoginFactor);
q<HTMLInputElement>('#login-student-id').addEventListener('change', resetLoginFactor);
q<HTMLInputElement>('#login-password').addEventListener('input', resetLoginFactor);
let qqPreviewTimer = 0;
q<HTMLInputElement>('#register-qq').addEventListener('input', () => {
  const qq = q<HTMLInputElement>('#register-qq').value.trim();
  const realName = q<HTMLInputElement>('#register-real-name').value.trim();
  const valid = /^[1-9]\d{4,11}$/.test(qq);
  const preview = q<HTMLElement>('[data-qq-preview]');
  const help = q<HTMLElement>('[data-qq-email]');
  window.clearTimeout(qqPreviewTimer);
  if (!valid) {
    preview.hidden = true;
    preview.replaceChildren();
    help.hidden = false;
    help.textContent = '用于重要通知联系与自动匹配官方 QQ 头像';
    return;
  }
  qqPreviewTimer = window.setTimeout(() => {
    preview.replaceChildren();
    const img = avatarImg({ qq, realName }, { size: 140, width: 32, height: 32, className: 'p-qq-preview-avatar' });
    const textWrap = el('div', undefined, 'p-qq-preview-text');
    textWrap.append(
      el('div', `联系邮箱：${qq}@qq.com`),
      el('small', '已实时匹配该 QQ 号对应的腾讯官方头像，请核对是否为本人')
    );
    preview.append(img, textWrap);
    preview.hidden = false;
    help.hidden = true;
  }, 160);
});
login.addEventListener('submit', async (e) => { e.preventDefault(); const b = q<HTMLButtonElement>('button[type=submit]', login); const studentId = q<HTMLInputElement>('#login-student-id').value.trim().toUpperCase(); if (mfaStudentId !== studentId) resetLoginFactor(); const revision = authRevision; try {
    await busy(b, async () => { const data = await api<Session & {
        mfaRequired?: boolean;
    }>('/auth/login', { studentId, password: q<HTMLInputElement>('#login-password').value, totp: mfaStudentId === studentId ? q<HTMLInputElement>('#login-totp').value.trim() || undefined : undefined }); if (revision !== authRevision) return; if (data.mfaRequired) {
        mfaStudentId = studentId;
        q('[data-login-totp]').hidden = false;
        q<HTMLInputElement>('#login-totp').required = true;
        q<HTMLInputElement>('#login-totp').focus();
        message(status, '密码已验证，请输入验证器动态码或恢复码。');
        return;
      }
      login.reset();
      try {
        if (data.user) {
          localStorage.setItem('studev_auth_user', JSON.stringify({
            id: data.user.id,
            nickname: data.user.nickname || data.user.studentId,
            role: data.user.role || 'user',
            qq: data.user.qq,
            verifiedAt: Date.now()
          }));
        }
      } catch {}
      location.assign(data.enrollmentRequired || data.passwordChangeRequired || data.profileRequired ? '/account/?setup=1' : safeNext(new URLSearchParams(location.search).get('next')));
    }, '正在登录…');
}
catch (e) {
    if (revision !== authRevision) return;
    const code = (e as {
        code?: string;
    }).code;
    if (code === 'MFA_REQUIRED' || code === 'TOTP_REQUIRED') {
        mfaStudentId = studentId;
        q('[data-login-totp]').hidden = false;
        q<HTMLInputElement>('#login-totp').required = true;
        q<HTMLInputElement>('#login-totp').focus();
    }
    message(status, errorText(e), 'error');
} });
register.addEventListener('submit', async event => {
    event.preventDefault();
    if (!checkPassword(register)) return;
    const button = q<HTMLButtonElement>('button[type=submit]', register);
    const password = q<HTMLInputElement>('#register-password');
    const studentId = q<HTMLInputElement>('#register-student-id').value.trim().toUpperCase();
    try {
        await busy(button, async () => {
            await api('/auth/register', {
                qq: q<HTMLInputElement>('#register-qq').value.trim(), studentId,
                realName: q<HTMLInputElement>('#register-real-name').value.trim(),
                password: password.value, nickname: q<HTMLInputElement>('#register-nickname').value.trim(),
            });
            register.reset();
            showTab('login');
            q<HTMLInputElement>('#login-student-id').value = studentId;
            q<HTMLInputElement>('#login-password').focus();
            message(status, '账号注册成功，请使用学号和新密码登录。', 'success');
        });
    } catch (error) {
        passwordError(error, password, status);
    }
});
q<HTMLButtonElement>('button[type=submit]', login).disabled = false;
q<HTMLButtonElement>('button[type=submit]', register).disabled = false;

q<HTMLInputElement>('#register-student-id').addEventListener('blur',event=>{const input=event.currentTarget as HTMLInputElement;input.value=input.value.trim().toUpperCase();});

q<HTMLInputElement>('#login-student-id').addEventListener('blur',event=>{const input=event.currentTarget as HTMLInputElement;input.value=input.value.trim().toUpperCase();});

initPasswordToggles();

// Links from account mail: ?reset=<token> sets a new password, ?delete=<token> confirms deleting the account.
const mailed = new URLSearchParams(location.search);
const resetForm = q<HTMLFormElement>('[data-reset-form]');
const deleteForm = q<HTMLFormElement>('[data-delete-form]');
function onlyForm(form: HTMLFormElement, title: string) {
    login.hidden = true; register.hidden = true; form.hidden = false;
    q('.p-auth-tabs').hidden = true;
    authTitle(title);
    history.replaceState(null, '', location.pathname);
}
const resetToken = mailed.get('reset');
const deleteToken = mailed.get('delete');
if (resetToken) {
    onlyForm(resetForm, '设置新密码');
    resetForm.addEventListener('submit', async (e) => { e.preventDefault(); const b = q<HTMLButtonElement>('button[type=submit]', resetForm); try {
        if (!checkPassword(resetForm)) return;
        const password = q<HTMLInputElement>('#reset-password').value;
        await busy(b, async () => {
            const done = await api<{ studentId: string }>('/auth/password/reset', { token: resetToken, password });
            resetForm.reset();
            resetForm.hidden = true; login.hidden = false; q('.p-auth-tabs').hidden = false; q('.p-auth h1').textContent = '登录';
            q<HTMLInputElement>('#login-student-id').value = done.studentId;
            q<HTMLInputElement>('#login-password').focus();
            message(status, '新密码已设置，请用它登录。', 'success');
        });
    } catch (e) { passwordError(e, q<HTMLInputElement>('#reset-password'), status); } });
} else if (deleteToken) {
    onlyForm(deleteForm, '注销账号');
    deleteForm.addEventListener('submit', async (e) => { e.preventDefault(); const b = q<HTMLButtonElement>('button[type=submit]', deleteForm); try {
        await busy(b, async () => {
            await api('/auth/account/delete/confirm', { token: deleteToken });
            try { localStorage.removeItem('studev_auth_user'); } catch {}
            deleteForm.hidden = true;
            message(status, '账号已注销。感谢你用过 StuDev。', 'success');
        });
    } catch (e) { message(status, errorText(e), 'error'); } });
}
// Forgotten password: a step of its own, as sign-in pages have it, carrying over the student ID already typed.
const forgot = q<HTMLFormElement>('[data-forgot-form]');
const tabs = q<HTMLElement>('.p-auth-tabs');
function showForgot(open: boolean) {
    resetLoginFactor();
    message(status);
    forgot.hidden = !open;
    login.hidden = open;
    register.hidden = true;
    tabs.hidden = open;
    authTitle(open ? '找回密码' : '登录');
    q('[data-forgot-ask]').hidden = false;
    q('[data-forgot-sent]').hidden = true;
    if (open) {
        const typed = q<HTMLInputElement>('#login-student-id').value.trim();
        const input = q<HTMLInputElement>('#forgot-student-id');
        if (typed) input.value = typed;
        input.focus();
    } else {
        showTab('login');
    }
}
q<HTMLButtonElement>('[data-forgot-open]').addEventListener('click', () => showForgot(true));
q<HTMLButtonElement>('[data-forgot-back]').addEventListener('click', () => showForgot(false));
q<HTMLButtonElement>('[data-forgot-again]').addEventListener('click', () => { q('[data-forgot-sent]').hidden = true; q('[data-forgot-ask]').hidden = false; });
forgot.addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = q<HTMLButtonElement>('button[type=submit]', forgot);
    const studentId = q<HTMLInputElement>('#forgot-student-id').value.trim().toUpperCase();
    try {
        await busy(b, async () => {
            await api('/auth/password/forgot', { studentId });
            q('[data-forgot-ask]').hidden = true;
            q('[data-forgot-sent]').hidden = false;
        });
    } catch (e) { message(status, errorText(e), 'error'); }
});
