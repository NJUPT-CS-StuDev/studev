using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Automation;
using StuDev.Data;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Timetable;

public static class ExamHistory
{
    public static FrameworkElement Make(ExamRecord record, string? selectedVersion = null, Action<string?>? selected = null)
    {
        var root = new StackPanel { Margin = new Thickness(0, 24, 0, 24) };
        if (record.Checked is { } at) root.Children.Add(Kit.Text($"公开考表核对时间 · {Exams.Time(at)}", Role.Caption, "muted", wrap: true));
        var versions = Exams.History(record);
        var affected = versions.Count(version => version.Changes.Count > 0);
        var heading = Kit.Line(10, Kit.Text("班级考表更新记录", Role.Heading), Kit.Text($"{versions.Count} 版{(affected > 0 ? $" · {affected} 次影响本班" : "")}", Role.Caption, "muted"));
        heading.Margin = new Thickness(0, 20, 0, 14); root.Children.Add(heading);
        Action? closeSelected = null;
        foreach (var group in Exams.HistoryGroups(versions))
        {
            if (group.Count == 1) { root.Children.Add(Edition(group[0])); continue; }
            var dates = string.Join(" – ", new[] { group[^1].Published, group[0].Published }.Distinct().Select(Exams.Time));
            var info = $"{group.Count} 版未记录本班变动";
            var gap = new Grid { ColumnSpacing = 14 };
            gap.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(20) });
            gap.ColumnDefinitions.Add(new ColumnDefinition());
            gap.Children.Add(new Border { Width = 1, Background = Paint.Brush("line") });
            gap.Children.Add(new Border { Width = 8, Height = 16, CornerRadius = new CornerRadius(4), Background = Paint.Brush("paper"), BorderBrush = Paint.Brush("muted"), BorderThickness = new Thickness(1) });
            var list = new StackPanel();
            var expanded = group.Any(v => v.Id == selectedVersion);
            var toggle = Kit.Disclosure($"{dates} · {info}", expanded, ShowGroup, Kit.Column(3, Kit.Text(dates, Role.Caption, "muted"), Kit.Text(info, Role.Caption, "muted")));
            toggle.Padding = new Thickness(16, 8, 16, 8);
            Grid.SetColumn(toggle, 1);
            gap.Children.Add(toggle);
            root.Children.Add(gap);
            root.Children.Add(list);
            if (expanded) ShowGroup(true);

            void ShowGroup(bool on)
            {
                if (on && list.Children.Count == 0)
                    foreach (var edition in group) list.Children.Add(Edition(edition));
                if (!on && group.Any(v => v.Id == selectedVersion)) { closeSelected?.Invoke(); selected?.Invoke(null); }
                list.Visibility = on ? Visibility.Visible : Visibility.Collapsed;
            }
        }
        return root;

        Grid Edition(Exams.Version version)
        {
            var current = version == versions[0];
            var counts = new[] { "added", "changed", "removed" }
                .Select(kind => (Kind: kind, Count: version.Changes.Count(c => c.Change == kind))).Where(p => p.Count > 0).ToList();
            var accent = counts.Count == 0 ? current ? "brand" : null
                : counts.Count == 1 && counts[0].Kind == "added" ? "free"
                : counts.Count == 1 && counts[0].Kind == "removed" ? "danger" : "warning";
            var open = version.Id == selectedVersion;
            var row = new Grid { ColumnSpacing = 14 };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(20) }); row.ColumnDefinitions.Add(new ColumnDefinition());
            var spine = new Grid();
            if (!current) spine.Children.Add(new Border { Width = 1, Background = Paint.Brush("line"), Height = 30, VerticalAlignment = VerticalAlignment.Top });
            if (version != versions[^1]) spine.Children.Add(new Border { Width = 1, Background = Paint.Brush("line"), Margin = new Thickness(0, 28, 0, 0) });
            if (current) spine.Children.Add(new Border { Width = 20, Height = 20, CornerRadius = new CornerRadius(10), Background = Paint.Brush("brandContainer"), VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 20, 0, 0) });
            spine.Children.Add(new Border { Width = 12, Height = 12, CornerRadius = new CornerRadius(6), Background = Paint.Brush(accent ?? "paper"), BorderBrush = Paint.Brush(accent ?? "muted"), BorderThickness = new Thickness(2), VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 24, 0, 0) });
            row.Children.Add(spine);
            var content = new StackPanel();
            var title = Kit.Column(4, Kit.Text(Exams.VersionTime(version), Role.Body, bold: true, wrap: true));
            if (current) title.Children.Add(new Border { Child = Kit.Text("当前版本", Role.Caption, "onBrandContainer", bold: true), Background = Paint.Brush("brandContainer"), Padding = new Thickness(7, 2, 7, 2), CornerRadius = new CornerRadius(6), HorizontalAlignment = HorizontalAlignment.Left });
            var impact = counts.Count == 0 ? Exams.Impact(version.Baseline, version.Changes)
                : string.Join(" · ", counts.Select(p => $"{Exams.ChangeName(p.Kind)} {p.Count} 门"));
            title.Children.Add(Kit.Text(impact, Role.Caption, counts.Count == 0 ? "muted" : accent!, wrap: true));
            if (Exams.VersionSeen(version) is { } seen) title.Children.Add(Kit.Text(seen, Role.Caption, "muted"));
            var card = new Border { Child = content, BorderBrush = current ? Paint.Faded("brand", .4) : Paint.Brush("line"), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(Paint.Number("radius", "card")), Margin = new Thickness(0, 0, 0, 14) };
            Grid.SetColumn(card, 1); row.Children.Add(card);
            var name = $"{Exams.VersionTime(version)} · {Exams.Impact(version.Baseline, version.Changes)}{(current ? " · 当前版本" : "")}";
            DisclosureButton tap = null!;
            tap = Kit.Disclosure(name, open, on =>
            {
                if (on) closeSelected?.Invoke();
                Show(on);
                selected?.Invoke(on ? version.Id : null);
            }, title);
            tap.Padding = new Thickness(16);
            AutomationProperties.SetAutomationId(tap, $"exam-version:{version.Id}");
            content.Children.Add(tap);
            Show(open);
            return row;

            void Show(bool on)
            {
                tap.Expanded = on;
                if (on) selectedVersion = version.Id;
                else if (selectedVersion == version.Id) selectedVersion = null;
                card.Background = current && on
                    ? Paint.Mix("exam.current", dark => Paint.Blend(Paint.Of("brand", dark), Paint.Of("surfaceRaised", dark), .07))
                    : Paint.Brush(on ? "surfaceRaised" : "surface");
                if (!on)
                {
                    if (selectedVersion == null) closeSelected = null;
                    if (content.Children.Count > 1) content.Children.RemoveAt(1);
                    return;
                }
                closeSelected = () => Show(false);
                var detail = new StackPanel { Margin = new Thickness(16, 0, 16, 12) };
                if (version.Changes.Count > 0)
                {
                    var changes = Kit.Column(6, Kit.Text("对本班的影响", Role.Label, bold: true));
                    foreach (var change in version.Changes)
                    {
                        var words = Kit.Column(3, Kit.Text(Names.Course(change.Course.Name), Role.Label, bold: true, wrap: true));
                        foreach (var line in Exams.ChangeLines(change)) words.Children.Add(Kit.Text(line, Role.Caption, "muted", wrap: true));
                        var changeRow = new Grid { ColumnSpacing = 10, Margin = new Thickness(0, 6, 0, 6) };
                        changeRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto }); changeRow.ColumnDefinitions.Add(new ColumnDefinition());
                        changeRow.Children.Add(Kit.Text(Exams.ChangeName(change.Change), Role.Caption, change.Change == "added" ? "free" : change.Change == "changed" ? "warning" : "danger", bold: true));
                        Grid.SetColumn(words, 1); changeRow.Children.Add(words); changes.Children.Add(changeRow);
                    }
                    detail.Children.Add(Section(changes));
                }
                var sources = Kit.Column(8, Kit.Text($"学校发布的文件 · {version.Files.Count} 份", Role.Label, bold: true), Sources(version.Files));
                detail.Children.Add(Section(sources)); content.Children.Add(detail);
            }
        }
    }

    private static Border Section(UIElement content) => new() { Child = content, BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 1, 0, 0), Padding = new Thickness(0, 12, 0, 0), Margin = new Thickness(0, 0, 0, 12) };

    private static FrameworkElement Sources(List<ExamSource> files)
    {
        var sources = new StackPanel();
        foreach (var group in files.GroupBy(source => source.Notice))
        {
            var first = group.First();
            var title = string.IsNullOrWhiteSpace(first.Title) ? "官方公告" : first.Title;
            var words = Kit.Column(4, Kit.Text(title + " ↗", Role.Label, wrap: true));
            if (first.Published is { } day) words.Children.Add(Kit.Text($"{Exams.Time(day[..10])} 官方发布", Role.Caption, "muted"));
            var announcement = new Tap(Paint.Clear, Paint.Brush("surfaceSunken")) { Content = words, MinHeight = Paint.Number("size", "target"), Padding = new Thickness(0, 6, 0, 6) };
            AutomationProperties.SetName(announcement, $"官方公告：{title}"); announcement.Click += (_, _) => Browse(group.Key);
            sources.Children.Add(announcement);
            var attachments = group.Where(source => !string.IsNullOrWhiteSpace(source.Url) && source.Url != group.Key).GroupBy(source => source.Url).ToDictionary(items => items.Key, items => items.Count());
            var adopted = new StackPanel();
            foreach (var source in group)
            {
                var name = Exams.FileName(source.File);
                if (attachments.GetValueOrDefault(source.Url) == 1)
                {
                    var file = new Tap(Paint.Clear, Paint.Brush("surfaceSunken")) { Content = Kit.Text(name + " ↗", Role.Label, "brand", wrap: true), MinHeight = Paint.Number("size", "target"), Padding = new Thickness(0, 8, 0, 8) };
                    AutomationProperties.SetName(file, $"官方附件：{name}"); file.Click += (_, _) => Browse(source.Url); adopted.Children.Add(file);
                }
                else { var text = Kit.Text(name, Role.Label, wrap: true); text.Margin = new Thickness(0, 8, 0, 8); adopted.Children.Add(text); }
            }
            foreach (var url in attachments.Where(item => item.Value > 1).Select(item => item.Key)) adopted.Children.Add(Kit.TextAction("官方附件", () => Browse(url)));
            sources.Children.Add(new Border { Child = adopted, BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(1, 0, 0, 0), Margin = new Thickness(8, 6, 0, 14), Padding = new Thickness(12, 0, 0, 0) });
        }
        return sources;
    }
    internal static void Browse(string url) => _ = Windows.System.Launcher.LaunchUriAsync(new Uri(url));

}
