using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using StuDev.Ui;

namespace StuDev;

public sealed partial class Shell
{
    // Linen owns placement, return navigation, scrolling, focus and unsaved form contents.
    // The application only knows how to refresh a menu whose backing data changed.
    private readonly PanelHost layer = new("返回", "关闭");
    private Control Trigger => FocusManager.GetFocusedElement(root.XamlRoot) as Control ?? me;
    private Action<StackPanel>? visibleMenu;

    internal void Menu(string title, Action<StackPanel> fill)
    {
        var body = Kit.Column(8);
        fill(body);
        var previous = visibleMenu;
        visibleMenu = fill;
        layer.Menu(Trigger, title, body, 416, () => visibleMenu = previous);
    }

    internal void RefreshMenu()
    {
        if (!layer.IsMenu || visibleMenu == null) return;
        var control = Trigger;
        var id = AutomationProperties.GetAutomationId(control);
        var label = AutomationProperties.GetName(control);
        var focus = control.FocusState;
        var body = Kit.Column(8);
        visibleMenu(body);
        if (id.Length > 0 || label.Length > 0)
            body.Loaded += (_, _) => DispatcherQueue.TryEnqueue(() =>
            {
                if (!body.IsLoaded) return;
                Pages.Find(body, c => c.IsEnabled && (id.Length > 0
                    ? AutomationProperties.GetAutomationId(c) == id : AutomationProperties.GetName(c) == label))
                    ?.Focus(focus == FocusState.Keyboard ? FocusState.Keyboard : FocusState.Programmatic);
            });
        layer.Refresh(body);
    }

    public void Sheet(string title, FrameworkElement content, double width = 460, Action? closed = null)
        => layer.Sheet(Trigger, title, content, width, closed);

    internal void RefreshSheet(FrameworkElement content) => layer.Refresh(content);
    internal void Back() => layer.Back();
    public new void Close() => layer.Close();
    public bool SheetOpen => layer.IsOpen;
}
