using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using StuDev.World;

namespace StuDev.Ui;

internal static class TaskMark
{
    public static Tap Create(PersonalTask task, Action toggle)
    {
        var done = task.Done is not null;
        var ring = task.Priority switch { 1 => Paint.Mix("p1", _ => Paint.Parse("#4f8cff")), 2 => Paint.Mix("p2", _ => Paint.Parse("#e8a33a")), 3 => Paint.Brush("danger"), _ => Paint.Brush("faint") };
        var box = new Grid { Width = 20, Height = 20 };
        box.Children.Add(new Border { CornerRadius = new CornerRadius(5), BorderThickness = new Thickness(done ? 0 : 1.5), BorderBrush = ring, Background = done ? Paint.Brush("brand") : Paint.Clear });
        if (done) box.Children.Add(Kit.Icon("m4.5 10.5 3.5 3.5 7.5-8", 14, "onBrand", 20, 2.4));
        var size = Paint.Number("size", "target");
        var tap = new Tap { Content = box, Width = size, Height = size, CornerRadius = new CornerRadius(6) };
        box.HorizontalAlignment = HorizontalAlignment.Center; box.VerticalAlignment = VerticalAlignment.Center;
        AutomationProperties.SetName(tap, $"{(done ? "标为未完成" : "完成")} · {task.Title}");
        tap.Click += (_, _) => toggle();
        return tap;
    }
}
