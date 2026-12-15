using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Data;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Me;

internal static partial class ProfileMenu
{
    private static Campus Campus => StuDev.World.Campus.Shared;

    private static string CollectionLink(string kind, string? where = null) =>
        $"/forms/?id={Product.Root.GetProperty("forms").GetProperty(kind).GetString()}{(where is null ? "" : $"&a.where={Uri.EscapeDataString(where)}")}";
    internal static UIElement Value(string text, string? small = null, string colour = "ink")
    {
        var v = Kit.Column(2, Kit.Text(text, Role.Label, colour, wrap: true));
        if (small is not null) v.Children.Add(Kit.Text(small, Role.Caption, "muted", wrap: true));
        return v;
    }
    internal static UIElement Switched(string text, string? small, bool on, Action<bool> turn)
    {
        var row = new Grid { ColumnSpacing = 16 };
        row.ColumnDefinitions.Add(new ColumnDefinition()); row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.Children.Add(Value(text, small));
        var toggle = Kit.Switch(on, turn, text); toggle.VerticalAlignment = VerticalAlignment.Center; Grid.SetColumn(toggle, 1); row.Children.Add(toggle);
        return row;
    }
    public static void Open() => Show("home");

    private static void Show(string section)
    {
        if (section == "account") { App.Open("me", "account"); return; }
        var title = section switch
        {
            "timetable" => "课表设置", "labs" => "实验安排", "appearance" => "外观",
            "reminders" => "上课和考试提醒", "background" => "托盘与开机启动",
            "about" => "关于 StuDev", _ => "个人中心"
        };
        App.Window?.Menu(title, page => Fill(section, page));
    }

    private static void Profile(StackPanel page, Action<string> open)
    {
        var campus = Campus;
        var user = Account.Shared.User;
        page.Children.Add(Kit.Row("", Value(user?.Nickname ?? "未登录", user is null ? "登录或注册" : "账号与安全"), () =>
        {
            if (user is null) SignIn.Show(() => open("account")); else open("account");
        }));
        PersonalMenu.Append(page, "profile", new()
        {
            ["schedule"] = campus.Selected is null ? null : new(Timetable.Personal.PersonalSheet.Open),
            ["timetable"] = new(() => open("timetable")),
            ["appearance"] = new(() => open("appearance")),
            ["reminders"] = new(() => open("reminders")),
            ["widgets"] = new(WidgetSheet.Open),
            ["background"] = new(() => open("background")),
            ["feedback"] = new(() => App.OpenLink(CollectionLink("feedback", "Windows · 个人中心"))),
            ["contribute"] = new(() => App.OpenLink(CollectionLink("data"))),
            ["members"] = user is null ? null : new(() => App.OpenLink("/members/")),
            ["forms"] = new(() => App.OpenLink("/forms/")),
            ["club"] = new(() => App.OpenLink("/club/")),
            ["updates"] = Updates.Ready is { } ready ? new(Updates.RestartNow, $"重启后更新至 {ready}") : new(() => UpdateSheet.Check(campus)),
            ["about"] = new(() => open("about"), Detail: Updates.Version),
        });
    }

    private static void Fill(string section, StackPanel page)
    {
        var campus = Campus;
        void Row(string key, UIElement value, Action? open = null) => page.Children.Add(Kit.Row(key, value, open));
        var info = campus.Classes.FirstOrDefault(c => c.Id == campus.Preferences.Class);
        if (section == "home") Profile(page, Show);
        if (section == "timetable")
        {
            Row("", Value("实验安排", "单独选择要显示的实验"), OpenLabs);
            var order = campus.Line?.Order ?? CampusLine.LayerOrder;
            var names = order.Except(campus.Line?.HiddenLayers ?? []).Select(Copy.Layer).ToArray();
            Row("", Value(Copy.Layer("title"), names.Length == 0 ? Copy.Layer("hidden") : string.Join(" › ", names)), () => Timetable.LayerSheet.Show(campus));
            if (campus.Run is { } run && campus.Term is { } term)
            {
                var settings = RunSettings.For(campus.Preferences, term.Term, run);
                var grade = int.TryParse(info?.Grade, out var year) ? term.Year - year + 1 : 0;
                Row("", Switched("启用早锻炼计划", $"本学期需完成 {run.Required} 次", settings.On ?? (grade is 1 or 2), on => campus.Preferences.Set("run", settings with { On = on }, StorageJson.Default.RunSettings)));
            }
            if (campus.Term is { } current)
            {
                var edits = Choices.Edits(campus.Preferences, current.Term);
                if (edits.Added.Count + edits.Hidden.Count + (edits.Names?.Count ?? 0) > 0)
                    Row("", Value("恢复班级课程", "恢复班级课表，保留自定义课程"), () => Choices.Edit(campus.Preferences, current.Term, e => new([], [], null, e.Custom)));
            }
        }
        if (section == "labs") LabsPage(page);
        if (section == "appearance") Row("主题", Pages.ChoiceField("主题", [("0", "跟随系统"), ("1", "浅色"), ("2", "深色")], Appearance.Current.ToString(), value => Appearance.Set(int.Parse(value))));
        if (section == "reminders")
        {
            var device = Device.Settings;
            Row("", Switched("课前提醒", "课程、实验和考试开始前提醒", device.Reminders, on => { Device.Set(Device.Settings with { Reminders = on }); App.Window?.RefreshMenu(); }));
            if (device.Reminders) Row("提前时间", Pages.ChoiceField("提前时间", [("5", "5 分钟"), ("10", "10 分钟"), ("15", "15 分钟"), ("30", "30 分钟")], device.Lead.ToString(), value => Device.Set(Device.Settings with { Lead = int.Parse(value) })));
        }
        if (section == "background")
        {
            var device = Device.Settings;
            Row("", Switched("关闭窗口后留在托盘", "关窗后仍可使用桌面小组件和提醒，可在托盘菜单中退出", device.Tray, on => Device.Set(Device.Settings with { Tray = on })));
            Row("", Switched("开机启动", "登录 Windows 后在后台启动", Device.StartsAtSignIn, on => Device.StartsAtSignIn = on));
        }
        if (section == "about")
        {
            page.Children.Add(Kit.Text($"StuDev {Updates.Version} · 数据 {campus.Repository?.Release.DataVersion ?? "尚未加载"}", Role.Caption, "muted"));
            PersonalMenu.Append(page, "about", new()
            {
                ["intro"] = new(() => App.OpenLink("/about/")),
                ["credits"] = new(() => App.OpenLink("/terms/#world-credits")),
                ["terms"] = new(() => App.OpenLink("/terms/")),
                ["privacy"] = new(() => App.OpenLink("/privacy/"))
            });
        }
    }
}
