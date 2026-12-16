using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Data;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Me;

internal static partial class ProfileMenu
{
    internal static void OpenLabs()
    {
        var expanded = new HashSet<string>();
        App.Window?.Menu(PersonalMenu.Find("schedule", "labs").Label, page => LabsPage(page, expanded));
    }

    private static void SetLabs(Func<LabChoices, LabChoices> change)
    {
        Campus.Preferences.Set("labs", change(Campus.Preferences.Get("labs", StorageJson.Default.LabChoices) ?? new()), StorageJson.Default.LabChoices);
        App.Window?.RefreshMenu();
    }

    private static List<string> Selected(List<string>? items, string key, bool on)
        => on ? [.. (items ?? []).Where(id => id != key)] : [.. (items ?? []).Append(key).Distinct()];

    private static void LabsPage(StackPanel page, HashSet<string> expanded)
    {
        var choices = Campus.Preferences.Get("labs", StorageJson.Default.LabChoices) ?? new();
        foreach (var name in choices.Classes ?? [])
            page.Children.Add(Kit.ListRow($"其他班级 · {name}", trailing: Kit.TextAction("移除",
                () => SetLabs(c => c with { Classes = Selected(c.Classes, name, true) }))));
        var extra = Kit.Field("", "例如 B240402", "实验班级");
        var field = new FormField("添加其他班级的实验", extra);
        void Add()
        {
            var name = extra.Text.Trim().ToUpperInvariant();
            if (!System.Text.RegularExpressions.Regex.IsMatch(name, @"^[A-Z]\d{6}(\([A-Z]{2}\))?$"))
            {
                field.Error = "请输入完整班号。";
                extra.Focus(FocusState.Programmatic);
                return;
            }
            SetLabs(c => c with { Classes = Selected(c.Classes, name, false) });
        }
        extra.TextChanged += (_, _) => field.Error = null;
        extra.KeyDown += (_, e) => { if (e.Key == Windows.System.VirtualKey.Enter) { e.Handled = true; Add(); } };
        page.Children.Add(field);
        var add = Kit.Button("添加", Add);
        add.HorizontalAlignment = HorizontalAlignment.Right;
        page.Children.Add(add);
        var facts = Campus.PersonalLabs;
        if (Campus.Error != null || facts.Count == 0)
        {
            var status = new StatusView();
            if (Campus.Error != null) status.Show(MessageKind.Error, "实验安排暂时无法加载。", "重试", Campus.Retry);
            else status.Show(MessageKind.Empty, "暂无这个班级的实验安排。");
            page.Children.Add(status);
        }
        foreach (var group in facts.GroupBy(Choices.LabSheet))
        {
            var sheet = group.Key;
            var enabled = choices.Off?.Contains(sheet) != true;
            page.Children.Add(Kit.ListRow(Choices.LabSource(group.First()), leading: Kit.LineIcon(PersonalMenu.Find("schedule", "labs").Icon),
                value: Kit.Text($"{group.Count()} 次", Role.Label, "muted"),
                trailing: Kit.Switch(enabled, on => SetLabs(c => c with { Off = Selected(c.Off, sheet, on) }), sheet)));
            if (!enabled) continue;
            foreach (var course in group.GroupBy(Choices.LabCourse))
            {
                var key = course.Key;
                var name = Names.Course(course.First().Course.Name);
                var participating = choices.Drop?.Contains(key) != true;
                var list = Kit.Column(0);
                void Show(bool open)
                {
                    if (open) expanded.Add(key); else expanded.Remove(key);
                    list.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
                    if (!open || list.Children.Count > 0) return;
                    foreach (var lab in course.OrderBy(l => l.Date).ThenBy(l => l.Start))
                        list.Children.Add(Switched($"{Clock.DateLabel(Clock.Parse(lab.Date))} {lab.Start}–{lab.End}",
                            $"{lab.Project} · {(lab.Room is { } room ? Names.Room(room) : lab.Location)}",
                            choices.Skip?.Contains(lab.Id) != true,
                            on => SetLabs(c => c with { Skip = Selected(c.Skip, lab.Id, on) })));
                }
                var toggle = Kit.Switch(participating, on => SetLabs(c => c with { Drop = Selected(c.Drop, key, on) }), $"参加{name}实验");
                if (!participating)
                {
                    page.Children.Add(Kit.ListRow(name, value: Kit.Text($"{course.Count()} 次", Role.Label, "muted"), trailing: toggle));
                    continue;
                }
                var summary = new Grid { ColumnSpacing = 8 };
                summary.ColumnDefinitions.Add(new ColumnDefinition());
                summary.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                summary.Children.Add(Kit.Text(name, Role.Body, wrap: true));
                var count = Kit.Text($"{course.Count()} 次", Role.Label, "muted");
                count.VerticalAlignment = VerticalAlignment.Center;
                Grid.SetColumn(count, 1);
                summary.Children.Add(count);
                var line = new Grid { ColumnSpacing = 12 };
                line.ColumnDefinitions.Add(new ColumnDefinition());
                line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                line.Children.Add(Kit.Disclosure($"{name} · {course.Count()} 次", expanded.Contains(key), Show, summary));
                Grid.SetColumn(toggle, 1);
                line.Children.Add(toggle);
                page.Children.Add(line);
                page.Children.Add(list);
                Show(expanded.Contains(key));
            }
        }
        page.Children.Add(Kit.ListRow("提供实验课表", "在浏览器提交，审核后更新课表",
            leading: Kit.LineIcon(PersonalMenu.Find("profile", "forms").Icon),
            open: () => App.OpenLink($"/forms/?id={Product.Root.GetProperty("forms").GetProperty("data").GetString()}")));
    }
}
