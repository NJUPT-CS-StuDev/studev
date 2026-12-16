using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Data;
using StuDev.Ui;
using StuDev.World;
using StuDev.Timetable.Personal;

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
        if (Campus.Selected is not { } selected || Campus.Term is not { } term) return;
        var plan = selected.Plan;
        var facts = Campus.PersonalLabs;
        page.Children.Add(Kit.Text("实验默认不加入日程。把提示词和班级最新的实验表或截图一起发给 AI，再把结果粘贴到这里。", Role.Label, "muted", wrap: true));
        var message = Kit.Text("", Role.Label, wrap: true);
        page.Children.Add(Kit.TextAction("复制提示词", () =>
        {
            try
            {
                var package = new Windows.ApplicationModel.DataTransfer.DataPackage();
                package.SetText(Reader.LabPrompt(term.Term, Campus.Preferences.Class));
                Windows.ApplicationModel.DataTransfer.Clipboard.SetContent(package);
                message.Text = "提示词已复制";
            }
            catch (Exception) { message.Text = "复制失败，请检查剪贴板后重试。"; }
        }));
        var input = Kit.Field("", "粘贴 AI 返回的 JSON", "实验表 JSON");
        input.AcceptsReturn = true;
        input.TextWrapping = TextWrapping.Wrap;
        input.Height = 98;
        page.Children.Add(input);
        page.Children.Add(Kit.Text("请提供每门课的完整安排。导入会替换同名课程，其他课程保留。", Role.Label, "muted", wrap: true));
        var preview = Kit.Column(10);
        input.TextChanged += (_, _) => { preview.Children.Clear(); message.Text = ""; };
        static string Describe(Lab lab) => $"{lab.Date} {lab.Start}–{lab.End} · {lab.Course.Name} · {lab.Project} · {lab.Location} {string.Join("、", lab.Teachers)}";
        page.Children.Add(Kit.Button("预览实验表", () =>
        {
            preview.Children.Clear();
            try
            {
                var draft = Reader.ParseLabs(input.Text, term, Campus.Periods, plan);
                var changes = draft.Changes.Where(c => c.Kind != "kept").ToList();
                message.Text = changes.Count == 0 ? "实验安排没有变化" : "核对实验安排";
                if (changes.Count == 0) return;
                foreach (var change in changes)
                {
                    var label = change.Kind switch { "removed" => "移除", "changed" => "调整", _ => "新增" };
                    var old = change.Before is int i ? Describe(plan.Labs!.Rows[i]) : null;
                    var next = change.After is int j ? Describe(draft.Next.Labs!.Rows[j]) : null;
                    preview.Children.Add(Kit.Text($"{label} · {next ?? old}", Role.Body, wrap: true));
                    if (old != null && next != null) preview.Children.Add(Kit.Text("原安排 · " + old, Role.Label, "muted", wrap: true));
                }
                preview.Children.Add(Kit.Action("确认导入", () => PersonalSheet.Save(selected, draft.Next), true));
            }
            catch (InvalidDataException error) { message.Text = error.Message; }
        }));
        page.Children.Add(message);
        page.Children.Add(preview);
        if (plan.Labs is { } file)
        {
            page.Children.Add(Kit.ListRow($"{facts.Count} 次实验", PersonalSheet.When(file.At) + " 导入",
                trailing: Kit.TextAction("移除实验表", () => PersonalSheet.Confirm("移除实验表？",
                    $"本学期导入的 {facts.Count} 次实验将从日程中移除。", () => PersonalSheet.Save(selected, plan with { Labs = null })))));
            foreach (var course in facts.GroupBy(Choices.LabCourse))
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
    }
}
