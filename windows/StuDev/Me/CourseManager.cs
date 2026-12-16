using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Data;
using StuDev.Ui;
using StuDev.World;
using static StuDev.Me.ProfileMenu;

namespace StuDev.Me;

internal sealed class CourseManager
{
    private readonly Campus campus = Campus.Shared;
    private bool showHidden;
    private string courseQuery = "";

    public static void Open() => App.Window?.Menu("课程", new CourseManager().CoursesPage);

    private static void ReturnToCourses()
    {
        App.Window?.Back();
        App.Window?.RefreshMenu();
    }

    private void Add()
    {
        App.Window?.Menu(Copy.Schedule("addLesson"), page => PersonalMenu.Append(page, "add", new()
        {
            ["catalog"] = new(() => App.Open("search", ("course", campus.Term!.Term))),
            ["custom"] = new(() => CustomCourseSheet.Open(null, () =>
            {
                courseQuery = "";
                showHidden = false;
                App.Window?.Back();
                ReturnToCourses();
            })),
        }));
    }

    private void Last()
    {
        App.Window?.Menu("提前结课", page =>
        {
            page.Children.Add(Kit.Text(Copy.Schedule("last"), Role.Label, "muted", wrap: true));
            if (campus.Selected is not { } selection) return;
            foreach (var (id, end) in selection.Plan.Last ?? [])
                page.Children.Add(Kit.Row("", Value(end.Name, $"{end.Date} 第 {end.Period} 节 · 撤销结课"),
                    () => Timetable.Personal.PersonalSheet.Save(selection, selection.Plan.Until(id, null))));
        });
    }

    private void CoursesPage(StackPanel page)
    {
        if (campus.Term is not { } term) { page.Children.Add(Pages.Empty("正在读取本机日程…")); return; }
        var edits = Choices.Edits(campus.Preferences, term.Term);
        var count = campus.Selected?.Plan.Last?.Count ?? 0;
        page.Children.Add(Kit.Line(18, Kit.TextAction(Copy.Schedule("addLesson"), Add),
            Kit.TextAction("提前结课" + (count == 0 ? "" : $" · {count} 门"), Last)));
        var query = Kit.Field(courseQuery, "搜索课程、代码或教师", "搜索我的课程");
        var search = Kit.SearchField(query); search.Margin = new Thickness(0, 14, 0, 8); page.Children.Add(search);
        var list = new StackPanel();
        page.Children.Add(Kit.Tabs([("shown", "已显示"), ("hidden", "已隐藏")],
            showHidden ? "hidden" : "shown", mode => { showHidden = mode == "hidden"; Results(); }, label: "课程显示状态"));
        page.Children.Add(list);
        if (edits.Added.Count + edits.Hidden.Count + (edits.Names?.Count ?? 0) > 0)
            page.Children.Add(Kit.TextAction("恢复班级课程", () =>
                Timetable.Personal.PersonalSheet.Confirm("恢复班级课程", "撤销选课、隐藏和名称调整，保留自定义课程。", () =>
                {
                    Choices.Edit(campus.Preferences, term.Term, e => new([], [], null, e.Custom));
                    showHidden = false;
                    courseQuery = "";
                    App.Window?.RefreshMenu();
                })));
        void Results()
        {
            list.Children.Clear();
            var groups = Choices.ManagedCourses(campus.BaseMeetings, campus.Line?.CourseMeetings ?? [], edits).Where(c => showHidden == c.Hidden).Where(c => c.Meetings.Any(m =>
                $"{m.Course.Name} {m.Course.Code} {edits.Names?.GetValueOrDefault(CourseIdentity.Key(m.Course.Code, m.Course.Name))} {string.Join(' ', m.Teachers.Select(t => t.Name))}".Contains(courseQuery, StringComparison.OrdinalIgnoreCase))).ToList();
            foreach (var course in groups)
            {
                var first = course.Meetings[0];
                var name = course.Source == "custom" ? first.Course.Name : edits.Names?.GetValueOrDefault(CourseIdentity.Key(first.Course.Code, first.Course.Name)) ?? Names.Course(first.Course.Name);
                var source = course.Source switch { "class" => "班级课程", "custom" => "自定义课程", _ => "从全校课程添加" };
                var said = $"{(course.Hidden ? "已隐藏 · " : "")}{source} · {string.Join('、', course.Meetings.Select(m => Clock.Weekdays[m.Weekday]).Distinct())}";
                var row = Kit.ListRow(name, said, open: () => CourseDetails(course), actionLabel: name);
                if (list.Children.Count == 0) row.BorderThickness = new Thickness(0);
                list.Children.Add(row);
            }
            if (groups.Count == 0) list.Children.Add(Pages.Empty(courseQuery.Length == 0 ? showHidden ? "暂无已隐藏的课程" : "暂无课程" : "没有找到这门课程。"));
        }
        query.TextChanged += (_, _) => { courseQuery = query.Text.Trim(); Results(); };
        Results();
    }
    private void CourseDetails(ManagedCourse course)
    {
        if (campus.Term is not { } term) return;
        var edits = Choices.Edits(campus.Preferences, term.Term);
        var first = course.Meetings[0];
        var identity = CourseIdentity.Key(first.Course.Code, first.Course.Name);
        var name = course.Source == "custom" ? first.Course.Name : edits.Names?.GetValueOrDefault(identity) ?? Names.Course(first.Course.Name);
        var custom = edits.Custom?.FirstOrDefault(c => $"custom:{c.Id}" == course.Id);
        var body = new StackPanel { Spacing = 6 };

        void Row(string key, string value, string? note = null, Action? open = null) => body.Children.Add(Kit.Row(key, Value(value, note), open));
        Row("来源", course.Source switch { "class" => $"班级课表 · {campus.Preferences.Class}", "custom" => "自定义课程", _ => "从全校课程添加" }, course.Hidden ? "已从个人课表隐藏" : null);
        if (custom is null && first.Course.Name != name) Row("原名", first.Course.Name);
        CourseInfo.Arrangements(body, campus.Periods, course.Meetings);
        if (custom is not null)
        {
            Row("", "编辑课程", "修改名称、时间、地点或教师", () => CustomCourseSheet.Open(custom, () =>
            {
                App.Window?.Back();
                ReturnToCourses();
                CourseDetails(Choices.ManagedCourses([], [], Choices.Edits(campus.Preferences, term.Term)).Single(c => c.Id == course.Id));
            }));
        }
        else
        {
            var nameArea = new StackPanel { Spacing = 4, Margin = new Thickness(0, 12, 0, 0) };
            body.Children.Add(nameArea);
            void NameEditor(bool editing)
            {
                nameArea.Children.Clear();
                var row = new Grid { ColumnSpacing = 12 };
                row.ColumnDefinitions.Add(new ColumnDefinition()); row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                if (!editing)
                {
                    row.Children.Add(Value(name));
                    var edit = Kit.TextAction("编辑名称", () => NameEditor(true)); Grid.SetColumn(edit, 1); row.Children.Add(edit);
                }
                else
                {
                    var naming = Kit.Field(name, "课程名称", "课程名称"); naming.MaxLength = 60; row.Children.Add(naming);
                    var save = Kit.TextAction("保存名称", () => { Choices.Rename(campus.Preferences, term.Term, identity, naming.Text.Trim()); ReturnToCourses(); CourseDetails(course); });
                    void Ready() { save.IsEnabled = naming.Text.Trim().Length > 0 && naming.Text.Trim() != name; save.Opacity = save.IsEnabled ? 1 : .45; }
                    naming.TextChanged += (_, _) => Ready(); Ready(); Grid.SetColumn(save, 1); row.Children.Add(save);
                    var secondary = Kit.Line(14, Kit.TextAction("取消", () => NameEditor(false), colour: "muted"));
                    if (edits.Names?.ContainsKey(identity) == true) secondary.Children.Add(Kit.TextAction("恢复原名", () => { Choices.Rename(campus.Preferences, term.Term, identity, null); ReturnToCourses(); CourseDetails(course); }, colour: "muted"));
                    nameArea.Children.Add(row); nameArea.Children.Add(secondary); return;
                }
                nameArea.Children.Add(row);
            }
            NameEditor(false);
        }
        var related = campus.PersonalLabs.Where(l => CourseIdentity.Same(l.Course.Code, l.Course.Name, first.Course.Code, first.Course.Name)).ToList();
        if (related.Count > 0)
        {
            body.Children.Add(Pages.Section("相关实验"));
            var choices = campus.Preferences.Get("labs", StorageJson.Default.LabChoices) ?? new();
            foreach (var lab in related)
            {
                var on = Choices.Labs([lab], choices).Count > 0;
                Row("", $"{Clock.DateLabel(Clock.Parse(lab.Date))} {lab.Start}–{lab.End}", $"{lab.Project} · {(lab.Room is { } room ? Names.Room(room) : lab.Location)}{(!on ? " · 已隐藏" : "")}");
            }
            Row("", "管理相关实验", "实验显示设置独立于理论课", OpenLabs);
        }
        body.Children.Add(new Border { Height = 16 });
        if (custom is not null) Row("", "删除自定义课程", null, () => { Choices.Hide(campus.Preferences, term.Term, course.Id); ReturnToCourses(); });
        else Row("", course.Hidden ? "恢复到课表" : course.Source == "added" ? "移除添加的课程" : "隐藏这门课", "只调整你的课表，相关实验保持原设置", () => { if (course.Hidden) Choices.Restore(campus.Preferences, term.Term, course.Id); else Choices.Hide(campus.Preferences, term.Term, course.Id); showHidden = false; courseQuery = ""; ReturnToCourses(); });
        App.Window?.Sheet(name, body, 560);
    }
}
