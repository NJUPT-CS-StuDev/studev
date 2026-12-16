using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Automation.Peers;
using Microsoft.UI.Xaml.Controls;
using StuDev.Ui;

namespace StuDev.Me;

/** The same private account as web and Android, inside the application. */
public sealed partial class AccountScreen : Screen
{
    private readonly Action back;
    private AccountState? state;
    private AccountUser? user;
    private string tab = "profile";
    private string student = "", realName = "", nickname = "", signature = "";
    private string password = "", newPassword = "", confirmPassword = "", code = "", secret = "";
    private List<string> recovery = [];
    private List<AccountDevice> devices = [];
    private string? devicesFor;
    private bool active, busy, verifying, devicesLoading;
    private int visit, verificationVisit, devicesVisit;
    private bool profileDirty;
    private string? notice, error, devicesError;
    private StatusView? status;
    private StackPanel? devicesRows;
    private StatusView? devicesStatus;
    private readonly List<Control> deviceControls = [];
    private readonly List<(Control Control, Func<bool> Ready)> controls = [];

    public AccountScreen(Action back)
    {
        this.back = back;
        Account.Shared.Changed += () => DispatcherQueue.TryEnqueue(AccountChanged);
        Paint.Turned += () => { if (active) Draw(); };
        Unloaded += (_, _) => Leave();
    }

    public override void Shown(object? argument)
    {
        active = true; visit++;
        tab = argument is "security" or "devices" ? (string)argument : "profile"; notice = error = null;
        Accept(Account.Shared.CachedState, true);
        Draw();
        _ = Verify();
        if (tab == "devices") _ = LoadDevices();
    }

    public void Leave()
    {
        active = false; visit++;
        ClearSecrets();
        // Hidden pages keep no editable secrets or recovery codes in their visual tree.
        Children.Clear(); controls.Clear(); deviceControls.Clear();
    }

    private void ClearSecrets() { password = newPassword = confirmPassword = code = secret = ""; recovery.Clear(); }
    private void Accept(AccountState? value, bool resetDrafts = false)
    {
        var next = value?.User ?? Account.Shared.User;
        if (resetDrafts || next?.Id != user?.Id || !profileDirty)
        {
            student = next?.StudentId ?? ""; realName = next?.RealName ?? "";
            nickname = next?.Nickname ?? ""; signature = next?.Signature ?? "";
            profileDirty = false;
        }
        if (next?.Id != user?.Id) { ClearSecrets(); devices.Clear(); devicesFor = null; }
        state = value; user = next;
    }

    private void AccountChanged()
    {
        if (!active || busy || verifying) return;
        var next = Account.Shared.User;
        if (next?.Id != user?.Id) { Accept(Account.Shared.CachedState, true); Draw(); }
    }

    private async Task Verify()
    {
        if (verifying && verificationVisit == visit || Account.Shared.User is null) return;
        var currentVisit = visit; var owner = Account.Shared.User.Id;
        verificationVisit = currentVisit; verifying = true; UpdateStatus(); EnableControls();
        try
        {
            var fresh = await Account.Shared.State();
            if (!active || currentVisit != visit || Account.Shared.User?.Id != owner) return;
            var changed = fresh.User != user || state?.ProfileRequired != fresh.ProfileRequired;
            Accept(fresh);
            if (changed) Draw();
        }
        catch (Exception failure) when (failure is PlatformFailure or HttpRequestException or TaskCanceledException)
        {
            if (active && currentVisit == visit) error = Message(failure);
        }
        finally
        {
            if (verificationVisit == currentVisit) verifying = false;
            if (active && currentVisit == visit)
            {
                if (Account.Shared.User?.Id != owner) { Accept(Account.Shared.CachedState, true); Draw(); }
                else { UpdateStatus(); EnableControls(); }
            }
        }
    }

    private static string Message(Exception failure) => failure is PlatformFailure platform ? platform.Message : "暂时连不上 StuDev，请检查网络后重试。";
    private void UpdateStatus()
    {
        if (status is null) return;
        if (error != null) status.Show(MessageKind.Error, error);
        else if (busy || verifying) status.Show(MessageKind.Progress, notice ?? "正在验证登录状态…");
        else if (notice != null) status.Show(MessageKind.Success, notice);
        else status.Clear();
    }

    private void Watch(Control control, Func<bool>? ready = null)
    {
        controls.Add((control, ready ?? (() => true)));
        control.IsEnabled = !busy && (ready?.Invoke() ?? true);
    }
    private void EnableControls() { foreach (var (control, ready) in controls) control.IsEnabled = !busy && ready(); }
    private async void Run(string progress, Func<Task> action)
    {
        if (busy || !active) return;
        var currentVisit = visit;
        busy = true; error = null; notice = progress; UpdateStatus(); EnableControls();
        try { await action(); }
        catch (Exception failure) when (failure is PlatformFailure or HttpRequestException or TaskCanceledException)
        {
            if (active && currentVisit == visit) { error = Message(failure); notice = null; }
        }
        finally
        {
            busy = false;
            if (active && currentVisit == visit) { Accept(Account.Shared.CachedState); Draw(); }
            else
            {
                ClearSecrets();
                if (active) { Accept(Account.Shared.CachedState); Draw(); }
            }
        }
    }

    private static StackPanel Words(string title, string? note = null)
    {
        var words = Kit.Column(3, Kit.Text(title, Role.Label, wrap: true));
        if (!string.IsNullOrEmpty(note)) words.Children.Add(Kit.Text(note, Role.Caption, "muted", wrap: true));
        return words;
    }
    private TextBox Field(StackPanel page, string label, string value, Action<string> change, string id, int max = 40, bool readOnly = false)
    {
        var box = Kit.Field(value, "", label); box.MaxLength = max; box.IsReadOnly = readOnly;
        AutomationProperties.SetAutomationId(box, id);
        box.TextChanged += (_, _) => { profileDirty = true; change(box.Text); };
        page.Children.Add(new FormField(label, box));
        Watch(box, () => !verifying && state is not null);
        return box;
    }
    private FormField SecretField(StackPanel page, string label, string value, Action<string> change, string id, string? help = null)
    {
        var box = new PasswordBox { Password = value, FontSize = 14.5, MinHeight = Paint.Number("size", "control") };
        AutomationProperties.SetName(box, label); AutomationProperties.SetAutomationId(box, id);
        var field = new FormField(label, box, help);
        box.PasswordChanged += (_, _) => { field.Error = null; change(box.Password); EnableControls(); };
        page.Children.Add(field); Watch(box);
        return field;
    }
    private Tap Action(StackPanel page, string label, string id, Action run, Func<bool>? ready = null, bool primary = false, string colour = "ink")
    {
        var action = Kit.Action(label, run, primary, colour); action.HorizontalAlignment = HorizontalAlignment.Right;
        AutomationProperties.SetAutomationId(action, id); Watch(action, ready); page.Children.Add(action); return action;
    }

    private void Draw()
    {
        if (!active) return;
        Children.Clear(); controls.Clear();
        var page = new StackPanel { Spacing = 16 };
        page.Children.Add(Pages.Header("账号", "", Kit.TextAction("返回", back, Icons.Back)));
        AutomationProperties.SetAutomationId(page, "account-page");
        if (user is null)
        {
            page.Children.Add(Pages.Empty("登录后可编辑个人资料、管理账号安全和查看已登录的设备。", Kit.Action("登录 StuDev", () => SignIn.Show(() => Shown(null)), true)));
            if (notice is not null) page.Children.Add(Kit.Text(notice, Role.Label, "muted", wrap: true));
            Children.Add(Pages.Frame(page, 680)); return;
        }
        SelectionGroup tabs = null!;
        tabs = Kit.Tabs([("profile", "我的账号"), ("security", "账号安全"), ("devices", "登录设备")], tab, next =>
        {
            if (busy) { tabs.SelectedKey = tab; return; }
            ClearSecrets(); tab = next; notice = error = null; Draw();
            if (tab == "devices" && devicesFor != user?.Id) _ = LoadDevices();
        }, label: "账号");
        page.Children.Add(tabs);
        status = new StatusView();
        AutomationProperties.SetAutomationId(status, "account-status");
        AutomationProperties.SetLiveSetting(status, AutomationLiveSetting.Polite);
        page.Children.Add(status); UpdateStatus();
        if (state?.PasswordChangeRequired == true || state?.EnrollmentRequired == true)
            page.Children.Add(Kit.Text($"请先在「账号安全」中{(state.PasswordChangeRequired ? "修改临时密码" : "绑定认证器")}，完成账号设置。", Role.Label, "brand", wrap: true));
        if (tab == "profile") Profile(page);
        else if (tab == "devices") Devices(page);
        else Security(page);
        page.Children.Add(Kit.Hairline());
        var exit = Kit.TextAction("退出登录", () => ConfirmExit(null), colour: "muted");
        AutomationProperties.SetAutomationId(exit, "account-signout"); Watch(exit); page.Children.Add(exit);
        Children.Add(Pages.Frame(page, 680));
    }

    private void Profile(StackPanel page)
    {
        var me = user!;
        var avatar = new AccountAvatar(64); avatar.Show(me);
        var identity = Kit.ListRow(me.Nickname, $"学号 {me.StudentId}", leading: avatar);
        page.Children.Add(identity);
        var rows = new StackPanel();
        void Row(string key, string value) => rows.Children.Add(Kit.Row(key, Words(string.IsNullOrEmpty(value) ? "未设置" : value)));
        Row("学号", me.StudentId); Row("姓名", me.RealName); Row("昵称", me.Nickname);
        Row("QQ 号", me.Qq); Row("联系邮箱", me.Email.Length > 0 ? me.Email : $"{me.Qq}@qq.com");
        foreach (var membership in me.Memberships ?? [])
            Row("所在组织", string.Join(" · ", new[] { membership.OrganizationName, membership.Position }.Where(value => value.Length > 0)));
        page.Children.Add(rows);
        var incomplete = state?.ProfileRequired == true || !me.ProfileComplete;
        if (incomplete)
        {
            page.Children.Add(Kit.Text("请填写学号和姓名，核对后与账号绑定。", Role.Label, "brand", wrap: true));
            Field(page, "学号", student, text => student = text, "account-student", 20, me.StudentId.Length > 0);
            Field(page, "真实姓名", realName, text => realName = text, "account-real-name", 40, me.RealName.Length > 0);
        }
        Field(page, "昵称（选填）", nickname, text => nickname = text, "account-nickname");
        Field(page, "个人签名（选填）", signature, text => signature = text, "account-signature", 120);
        page.Children.Add(Kit.Text("不填昵称则使用默认昵称。其他成员可以看到你的头像、昵称和签名。姓名、学号和联系方式仅本人和有权限的管理员可见。", Role.Caption, "muted", wrap: true));
        Action(page, incomplete ? "确认并绑定身份" : "保存个人资料", "account-save-profile", () => Run("正在保存…", async () =>
        {
            await Account.Shared.SaveProfile(me.Revision, student, realName, nickname, signature);
            Accept(Account.Shared.CachedState, true); notice = "资料已保存。";
        }), () => !verifying && state is not null && !state.PasswordChangeRequired && !state.EnrollmentRequired && !state.MfaRequired, true);
        if (error is not null) page.Children.Add(Kit.TextAction("刷新账号信息", () => _ = Verify(), Icons.Again));
        page.Children.Add(Kit.Row("同步", Words("开启日程同步后，可在其他设备查看日程和待办", "桌面小组件位置、提醒和后台运行设置保留在这台电脑")));
    }

    private void Devices(StackPanel page)
    {
        page.Children.Add(Kit.Text("在这里查看哪些浏览器和应用登录了你的账号，也可以让它们退出登录。", Role.Label, "muted", wrap: true));
        var refresh = Kit.TextAction("刷新", () => _ = LoadDevices(), Icons.Again);
        refresh.HorizontalAlignment = HorizontalAlignment.Right;
        AutomationProperties.SetAutomationId(refresh, "account-refresh-devices"); Watch(refresh, () => !devicesLoading); page.Children.Add(refresh);
        devicesStatus = new StatusView(); page.Children.Add(devicesStatus);
        devicesRows = new StackPanel(); page.Children.Add(devicesRows); DrawDevices();
    }

    private void DrawDevices()
    {
        if (devicesRows is null) return;
        foreach (var old in deviceControls) controls.RemoveAll(value => ReferenceEquals(value.Control, old));
        deviceControls.Clear();
        devicesRows.Children.Clear();
        if (devicesError != null) devicesStatus?.Show(MessageKind.Error, devicesError);
        else if (devicesLoading) devicesStatus?.Show(MessageKind.Progress, "正在加载登录设备…");
        else devicesStatus?.Clear();
        foreach (var device in devices)
        {
            var created = DateTimeOffset.TryParse(device.CreatedAt, out var at) ? at.ToOffset(TimeSpan.FromHours(8)).ToString("yyyy年M月d日 HH:mm") : device.CreatedAt;
            var revoke = Kit.TextAction("退出", () => ConfirmExit(device), colour: "muted");
            AutomationProperties.SetAutomationId(revoke, device.Current ? "account-revoke-current" : "account-revoke-device");
            AutomationProperties.SetHelpText(revoke, device.DeviceName);
            Watch(revoke); deviceControls.Add(revoke);
            devicesRows.Children.Add(Kit.ListRow(device.DeviceName + (device.Current ? " · 当前设备" : ""),
                $"{(device.Kind == "cookie" ? "浏览器" : "应用")} · 登录于 {created}", trailing: revoke));
        }
        if (!devicesLoading && devicesError is null && devicesFor is not null && devices.Count == 0) devicesRows.Children.Add(Pages.Empty("暂无登录设备。"));
    }

    private async Task LoadDevices()
    {
        if (devicesLoading && devicesVisit == visit || user is null) return;
        var owner = user.Id; var currentVisit = visit;
        devicesVisit = currentVisit;
        devicesLoading = true; devicesError = null;
        // Retain the current rows and focused action during refresh.
        devicesStatus?.Show(MessageKind.Progress, "正在加载登录设备…");
        EnableControls();
        try
        {
            var found = await Account.Shared.Devices();
            if (active && visit == currentVisit && Account.Shared.User?.Id == owner) { devices = found; devicesFor = owner; }
        }
        catch (Exception failure) when (failure is PlatformFailure or HttpRequestException or TaskCanceledException)
        { if (active && visit == currentVisit) devicesError = Message(failure); }
        finally
        {
            if (devicesVisit == currentVisit) devicesLoading = false;
            if (active && visit == currentVisit && tab == "devices") { DrawDevices(); EnableControls(); }
        }
    }

    private void ConfirmExit(AccountDevice? device)
    {
        Confirm(device is null ? "退出此账号？" : $"退出{device.DeviceName}？", "退出后，这台设备需要重新登录才能继续使用账号。", "确认退出", () => Run("正在退出…", async () =>
        {
            if (device is null) await Account.Shared.SignOut(); else await Account.Shared.RevokeDevice(device.Id);
            if (device is null || device.Current) { Accept(null, true); notice = "已退出登录。"; }
            else { devices.RemoveAll(value => value.Id == device.Id); notice = "设备已退出登录。"; }
        }));
    }

    private async void Confirm(string title, string text, string label, Action confirm)
    {
        if (!active || busy || XamlRoot == null) return;
        var owner = user?.Id;
        var currentVisit = visit;
        if (!await Kit.Confirm(XamlRoot, title, text, label, "取消", destructive: true)) return;
        if (active && visit == currentVisit && Account.Shared.User?.Id == owner) confirm();
    }
}
