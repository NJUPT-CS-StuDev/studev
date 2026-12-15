using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Data;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Me;

internal static partial class ProfileMenu
{
    internal static void OpenLabs() => Show("labs");

    private static void SetLabs(Func<LabChoices, LabChoices> change)
    {
        Campus.Preferences.Set("labs", change(Campus.Preferences.Get("labs", StorageJson.Default.LabChoices) ?? new()), StorageJson.Default.LabChoices);
        App.Window?.RefreshMenu();
    }
    private static void LabsPage(StackPanel page)
    {
        page.Children.Add(Kit.Text("可以单独选择要显示的实验。隐藏理论课不会影响实验安排。", Role.Label, "muted", wrap: true));
        var choices = Campus.Preferences.Get("labs", StorageJson.Default.LabChoices) ?? new();
        foreach (var name in choices.Classes ?? []) page.Children.Add(Kit.Row("", Value($"其他班级 · {name}"), () => SetLabs(c => c with { Classes = (c.Classes ?? []).Where(k => k != name).ToList() })));
        var extra = Kit.Field("", "添加其他班实验，如 B240402", "实验班级");
        var addError = Kit.Text("", Role.Caption, "danger", wrap: true);
        page.Children.Add(Kit.Line(8, extra, Kit.Button("添加", () => { var name = extra.Text.Trim().ToUpperInvariant(); if (!System.Text.RegularExpressions.Regex.IsMatch(name, @"^[A-Z]\d{6}(\([A-Z]{2}\))?$")) { addError.Text = "请输入完整班号。"; return; } SetLabs(c => c with { Classes = [.. (c.Classes ?? []).Append(name).Distinct()] }); })));
        page.Children.Add(addError);
        if (Campus.Error is not null) page.Children.Add(Kit.Row("", Value("实验安排暂时无法加载"), Campus.Retry));
        var facts = Campus.PersonalLabs;
        foreach (var group in facts.GroupBy(Choices.LabSheet))
        {
            var sheet = group.Key;
            page.Children.Add(Kit.Row("", Switched(sheet, $"{group.Count()} 次实验", choices.Off?.Contains(sheet) != true, on => SetLabs(c => c with { Off = on ? (c.Off ?? []).Where(s => s != sheet).ToList() : [.. (c.Off ?? []).Append(sheet).Distinct()] }))));
            foreach (var course in group.GroupBy(Choices.LabCourse))
            {
                var key = course.Key;
                page.Children.Add(Kit.Row("", Switched(Names.Course(course.First().Course.Name), null, choices.Drop?.Contains(key) != true, on => SetLabs(c => c with { Drop = on ? (c.Drop ?? []).Where(k => k != key).ToList() : [.. (c.Drop ?? []).Append(key).Distinct()] }))));
                if (choices.Off?.Contains(sheet) == true || choices.Drop?.Contains(key) == true) continue;
                foreach (var lab in course) page.Children.Add(Kit.Row("", Switched($"{Clock.DateLabel(Clock.Parse(lab.Date))} {lab.Start}–{lab.End}", $"{lab.Project} · {(lab.Room is { } room ? Names.Room(room) : lab.Location)}", choices.Skip?.Contains(lab.Id) != true, on => SetLabs(c => c with { Skip = on ? (c.Skip ?? []).Where(id => id != lab.Id).ToList() : [.. (c.Skip ?? []).Append(lab.Id).Distinct()] }))));
            }
        }
        if (facts.Count == 0) page.Children.Add(Pages.Empty("暂无这个班级的实验安排。"));
        page.Children.Add(Kit.Row("", Value("提供实验课表", "在浏览器提交，审核后更新课表"), () => App.OpenLink($"/forms/?id={Product.Root.GetProperty("forms").GetProperty("data").GetString()}")));
    }
}
