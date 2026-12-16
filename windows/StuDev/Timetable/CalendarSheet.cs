using Microsoft.UI.Xaml;
using Microsoft.Windows.Storage.Pickers;
using StuDev.Data;
using StuDev.Me;
using StuDev.Ui;
using StuDev.World;
using Agenda = StuDev.World.Calendar;

namespace StuDev.Timetable;

internal static class CalendarSheet
{
    internal static void Show(Shell window, Campus campus)
    {
        var kinds = new HashSet<string> { "lessons", "exams", "tasks", "run" };
        window.Menu("导出到日历", body =>
        {
            if (campus.Line is not { } line)
            {
                body.Children.Add(Kit.Text("正在读取日程…", Role.Label, "muted"));
                return;
            }
            var term = line.Term.Term;
            var reminders = (campus.Preferences.Get("examReminders", StorageJson.Default.ListString)
                ?? [.. Agenda.DefaultReminders]).ToHashSet();
            body.Children.Add(Kit.Text($"{term} · 按当前日程导出。安排有变动时，请重新导出。", Role.Label, "muted", wrap: true));
            if (campus.Missing.Count != 0)
                body.Children.Add(Kit.Text("部分安排暂时无法读取，只导出本机已有的安排。", Role.Label, "muted", wrap: true));

            var message = Kit.Text("", Role.Label, "muted", wrap: true);
            var remindersPanel = Kit.Column(8);
            List<CalendarEntry> entries = [];
            Tap save = null!;
            save = Kit.Button("保存日历文件", Save);

            void Update()
            {
                entries = Agenda.Entries(line, kinds, reminders);
                remindersPanel.Visibility = kinds.Contains("exams") ? Visibility.Visible : Visibility.Collapsed;
                message.Text = entries.Count == 0 ? "所选日程暂无可导出的安排。" : "";
                message.Visibility = entries.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
                save.IsEnabled = entries.Count > 0;
            }
            void Kind(string key, string label)
            {
                body.Children.Add(ProfileMenu.Switched(label, null, kinds.Contains(key), on =>
                {
                    if (on) kinds.Add(key); else kinds.Remove(key);
                    Update();
                }));
            }
            Kind("lessons", "课程");
            Kind("exams", "考试");
            Kind("tasks", "待办");
            if (line.Run != null) Kind("run", "早锻炼");

            remindersPanel.Children.Add(Kit.Text("考试提醒", Role.Label, bold: true));
            foreach (var (key, name) in Copy.ExamReminders)
                remindersPanel.Children.Add(ProfileMenu.Switched(name, null, reminders.Contains(key), on =>
                {
                    if (on) reminders.Add(key); else reminders.Remove(key);
                    campus.Preferences.Set("examReminders", Copy.ExamReminders.Select(pair => pair.Key).Where(reminders.Contains).ToList(), StorageJson.Default.ListString);
                    Update();
                }));
            body.Children.Add(remindersPanel);
            body.Children.Add(message);
            body.Children.Add(save);
            Update();

            async void Save()
            {
                var owner = campus.Preferences.Owner;
                save.IsEnabled = false;
                try
                {
                    var name = $"StuDev {term}";
                    var content = Agenda.File(name, entries, DateTimeOffset.UtcNow);
                    var picker = new FileSavePicker(window.AppWindow.Id)
                    {
                        Title = "导出到日历", SuggestedFileName = name, DefaultFileExtension = ".ics",
                    };
                    picker.FileTypeChoices.Add("iCalendar", new List<string> { ".ics" });
                    if (await picker.PickSaveFileAsync() is not { } file || !body.IsLoaded ||
                        owner != campus.Preferences.Owner || term != campus.Term?.Term) return;
                    await File.WriteAllTextAsync(file.Path, content);
                    message.Text = "已保存日历文件。";
                    message.Visibility = Visibility.Visible;
                }
                catch (InvalidDataException error)
                {
                    message.Text = error.Message;
                    message.Visibility = Visibility.Visible;
                }
                catch (Exception)
                {
                    message.Text = "没有保存成功，请换个位置重试。";
                    message.Visibility = Visibility.Visible;
                }
                finally { save.IsEnabled = entries.Count > 0; }
            }
        });
    }
}
