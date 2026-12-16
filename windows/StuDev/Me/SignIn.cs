using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using StuDev.Data;
using StuDev.Ui;

namespace StuDev.Me;

public static class SignIn
{
    private const string Offline = "暂时连不上 StuDev，请检查网络后重试。";

    private static FormField Input(string label, Control editor, string id, string? help = null)
    {
        AutomationProperties.SetAutomationId(editor, id);
        var field = new FormField(label, editor, help);
        if (editor is TextBox text) text.TextChanged += (_, _) => field.Error = null;
        if (editor is PasswordBox password) password.PasswordChanged += (_, _) => field.Error = null;
        return field;
    }

    private static void Invalid(FormField field, string reason)
    {
        field.Error = reason;
        field.Editor.Focus(FocusState.Programmatic);
    }

    private static PasswordBox Password() => new() { FontSize = 14.5, MinHeight = Paint.Number("size", "control") };

    public static void Show(Action? signedIn = null)
    {
        var student = Kit.Field("", "", "学号");
        var password = Password();
        var totp = Kit.Field("", "", "动态验证码或恢复码");
        totp.MaxLength = 64;
        var number = Input("学号", student, "account-login-student");
        var secret = Input("密码", password, "account-login-password");
        var factor = Input("动态验证码或恢复码", totp, "account-login-factor");
        factor.Visibility = Visibility.Collapsed;
        var status = new StatusView();
        var busy = false;
        var active = true;
        var controls = new List<Control> { student, password, totp };
        var go = Kit.Action("登录", Go, go: true);
        go.HorizontalAlignment = HorizontalAlignment.Stretch;
        AutomationProperties.SetAutomationId(go, "account-submit");
        var register = Kit.TextAction("还没有账号？注册 StuDev", Register);
        AutomationProperties.SetAutomationId(register, "account-register");
        var forgot = Kit.TextAction("忘记密码？发送重置链接", Forgot);
        register.HorizontalAlignment = forgot.HorizontalAlignment = HorizontalAlignment.Center;
        controls.AddRange([go, register, forgot]);

        void Busy(bool value)
        {
            busy = value;
            foreach (var control in controls) control.IsEnabled = !value;
        }
        async void Go()
        {
            if (!active || busy) return;
            status.Clear();
            if (string.IsNullOrWhiteSpace(student.Text)) { Invalid(number, "请填写学号。"); return; }
            if (password.Password.Length == 0) { Invalid(secret, "请填写密码。"); return; }
            var challenged = factor.Visibility == Visibility.Visible;
            if (challenged && string.IsNullOrWhiteSpace(totp.Text)) { Invalid(factor, "请填写动态验证码或恢复码。"); return; }

            Busy(true);
            status.Show(MessageKind.Progress, "正在登录…");
            try
            {
                await Account.Shared.SignIn(student.Text, password.Password, challenged ? totp.Text : "");
                if (!active) return;
                App.Window?.Close();
                if (signedIn is not null) signedIn();
                else if (Account.Shared.CachedState is { } state && (state.EnrollmentRequired || state.PasswordChangeRequired || state.ProfileRequired || state.MfaRequired)) App.Open("me", "account");
            }
            catch (PlatformFailure failure)
            {
                if (!active) return;
                Busy(false);
                status.Clear();
                if (failure.Code.StartsWith("MFA_", StringComparison.Ordinal))
                {
                    factor.Visibility = Visibility.Visible;
                    if (failure.Code == "MFA_REQUIRED") totp.Focus(FocusState.Programmatic);
                    else Invalid(factor, failure.Message);
                }
                else if (failure.Code == "INVALID_STUDENT_ID") Invalid(number, failure.Message);
                else status.Show(MessageKind.Error, failure.Message);
            }
            catch (Exception failure) when (failure is HttpRequestException or TaskCanceledException)
            { if (active) status.Show(MessageKind.Error, Offline); }
            finally { if (active && busy) Busy(false); }
        }
        async void Forgot()
        {
            if (!active || busy) return;
            status.Clear();
            if (!System.Text.RegularExpressions.Regex.IsMatch(student.Text.Trim(), "^[A-Za-z0-9]{6,20}$"))
            { Invalid(number, "请先填写 6–20 位字母或数字学号。"); return; }
            Busy(true);
            status.Show(MessageKind.Progress, "正在请求重置链接…");
            try
            {
                await Account.Forgot(student.Text);
                if (active) status.Show(MessageKind.Success, "如果这个学号已注册，重置链接会发到绑定的 QQ 邮箱，30 分钟内有效。");
            }
            catch (PlatformFailure failure) { if (active) status.Show(MessageKind.Error, failure.Message); }
            catch (Exception failure) when (failure is HttpRequestException or TaskCanceledException)
            { if (active) status.Show(MessageKind.Error, Offline); }
            finally { if (active) Busy(false); }
        }
        void ResetFactor()
        {
            if (busy) return;
            factor.Visibility = Visibility.Collapsed;
            totp.Text = "";
            status.Clear();
        }
        student.TextChanged += (_, _) => ResetFactor();
        password.PasswordChanged += (_, _) => ResetFactor();
        password.KeyDown += (_, e) => { if (e.Key == Windows.System.VirtualKey.Enter) { e.Handled = true; Go(); } };
        totp.KeyDown += (_, e) => { if (e.Key == Windows.System.VirtualKey.Enter) { e.Handled = true; Go(); } };
        var column = Kit.Column(12, Kit.Notice("登录后可使用 AI 免费额度，并在手机和电脑间同步待办。"),
            number, secret, factor, status, go, forgot, register);
        App.Window?.Sheet("登录 StuDev", column, 420, () => { active = false; password.Password = ""; totp.Text = ""; });
    }

    private static void Register()
    {
        var student = Kit.Field("", "", "学号");
        var realName = Kit.Field("", "", "真实姓名");
        var nickname = Kit.Field("", "", "昵称（选填）");
        var qq = Kit.Field("", "", "QQ 号");
        var password = Password();
        var confirm = Password();
        student.MaxLength = 20;
        realName.MaxLength = nickname.MaxLength = 40;
        qq.MaxLength = 12;
        var number = Input("学号", student, "account-register-student");
        var name = Input("真实姓名", realName, "account-register-name");
        var alias = Input("昵称（选填）", nickname, "account-register-nickname", "留空将使用默认昵称。其他成员可以看到你的头像、昵称和签名。");
        var contact = Input("QQ 号", qq, "account-register-qq", "QQ 邮箱用于接收通知、重置密码和确认注销，QQ 头像可用作 StuDev 头像。姓名、学号和联系方式仅本人和有权限的管理员可见。");
        var secret = Input("密码", password, "account-register-password", NewPassword.Help);
        var repeat = Input("确认密码", confirm, "account-register-confirm");
        var busy = false; var active = true;
        var agree = new CheckBox
        {
            Content = Kit.Text("我已阅读并同意《用户协议》与《隐私政策》。", Role.Caption, "muted", wrap: true),
            HorizontalAlignment = HorizontalAlignment.Stretch,
            MinWidth = 0
        };
        AutomationProperties.SetName(agree, "同意用户协议与隐私政策");
        var links = Kit.Picks(Kit.TextAction("用户协议", async () => await Windows.System.Launcher.LaunchUriAsync(new Uri($"{Repository.Site}/terms/"))),
            Kit.TextAction("隐私政策", async () => await Windows.System.Launcher.LaunchUriAsync(new Uri($"{Repository.Site}/privacy/"))));
        var status = new StatusView();
        var controls = new List<Control> { student, realName, nickname, qq, password, confirm, agree };
        var submit = Kit.Action("创建账号", Create, true);
        submit.HorizontalAlignment = HorizontalAlignment.Right;
        AutomationProperties.SetAutomationId(submit, "account-register-submit");
        var back = Kit.TextAction("已有账号？返回登录", () => App.Window?.Back());
        controls.AddRange([submit, back]);
        void Busy(bool value)
        {
            busy = value;
            foreach (var control in controls) control.IsEnabled = !value;
        }
        async void Create()
        {
            if (busy || !active) return;
            status.Clear();
            if (string.IsNullOrWhiteSpace(student.Text)) { Invalid(number, "请填写学号。"); return; }
            if (string.IsNullOrWhiteSpace(realName.Text)) { Invalid(name, "请填写真实姓名。"); return; }
            if (string.IsNullOrWhiteSpace(qq.Text)) { Invalid(contact, "请填写 QQ 号。"); return; }
            if (NewPassword.Problem(password.Password) is { } problem) { Invalid(secret, problem); return; }
            if (password.Password != confirm.Password) { Invalid(repeat, "两次输入的密码不一致。"); return; }
            if (agree.IsChecked != true)
            {
                status.Show(MessageKind.Error, "请先阅读并同意用户协议与隐私政策。");
                agree.Focus(FocusState.Programmatic);
                return;
            }
            Busy(true);
            status.Show(MessageKind.Progress, "正在注册…");
            try
            {
                await Account.Register(student.Text, realName.Text, nickname.Text, qq.Text, password.Password);
                if (active) App.Window?.Back();
            }
            catch (PlatformFailure failure)
            {
                if (!active) return;
                Busy(false);
                status.Clear();
                var field = failure.Code switch
                {
                    "INVALID_STUDENT_ID" or "STUDENT_ID_ALREADY_REGISTERED" => number,
                    "INVALID_REAL_NAME" => name,
                    "INVALID_NICKNAME" => alias,
                    "INVALID_QQ" or "QQ_ALREADY_REGISTERED" => contact,
                    "PASSWORD_POLICY" => secret,
                    _ => null
                };
                if (field != null) Invalid(field, failure.Message);
                else status.Show(MessageKind.Error, failure.Message);
            }
            catch (Exception failure) when (failure is HttpRequestException or TaskCanceledException)
            { if (active) status.Show(MessageKind.Error, Offline); }
            finally { if (active && busy) Busy(false); }
        }
        var column = Kit.Column(14, Kit.Notice("注册后可用同一账号登录网页、手机和电脑。"),
            number, name, alias, contact, secret, repeat, agree, links, status, submit, back);
        App.Window?.Sheet("注册 StuDev", column, 460, () => { active = false; password.Password = confirm.Password = ""; });
    }
}
