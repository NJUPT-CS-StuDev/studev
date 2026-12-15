using System.Text.Json;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using StuDev.Ui;

namespace StuDev.Ai;

internal static class ToolSettings
{
    public static void Fill(StackPanel page)
    {
        var access = ToolAccess.Shared;
        Heading(page, Copy.Assistant("campusTools"));
        foreach (var (group, items) in ToolMenu.For(Assistant.Shared.Tools))
        {
            var tools = new StackPanel { Visibility = Visibility.Collapsed };
            var title = Kit.Text(group, Role.Label, wrap: true);
            var enabledCount = Kit.Text("", Role.Caption, "muted");
            void Count() => enabledCount.Text = $"{items.Count(tool => access.CampusAllowed(tool.Name))} 项已启用";
            Count();
            page.Children.Add(Kit.Disclosure(group, false, open =>
                tools.Visibility = open ? Visibility.Visible : Visibility.Collapsed, Kit.Line(8, title, enabledCount)));
            foreach (var tool in items)
                tools.Children.Add(Kit.Row("", Toggle(tool.Label, access.CampusAllowed(tool.Name), enabled => { access.SetCampus(tool.Name, enabled); Count(); })));
            page.Children.Add(tools);
        }

        Heading(page, Copy.Assistant("externalTools"));
        var external = new StackPanel();
        page.Children.Add(external);
        FillExternal(external);

        Heading(page, Copy.Assistant("experiments"));
        var options = new StackPanel { Spacing = 8 };
        var status = Kit.Text("", Role.Caption, "muted", wrap: true);
        var key = new PasswordBox { Password = access.BrowserKey, PlaceholderText = "客户端密钥" };
        AutomationProperties.SetName(key, "Local Runtime 客户端密钥");
        var available = new StackPanel();
        Tap? load = null, forget = null;
        load = Kit.TextAction("连接", () => App.Watch(Read()));
        forget = Kit.TextAction("移除密钥", () => { access.Disconnect(); key.Password = ""; Catalogue(); }, colour: "muted");
        void Catalogue()
        {
            options.Visibility = access.Enabled ? Visibility.Visible : Visibility.Collapsed;
            available.Children.Clear();
            forget!.Visibility = access.BrowserKey.Length == 0 ? Visibility.Collapsed : Visibility.Visible;
            status.Foreground = Paint.Brush("muted");
            status.Text = access.BrowserKey.Length == 0 ? "" : access.Catalogue.Count == 0 ? "暂无已授权的只读网页工具。" : $"已连接 · 已授权 {access.Catalogue.Count} 项工具";
            foreach (var tool in access.Catalogue)
                available.Children.Add(Kit.Row("", Toggle(tool.Title, access.BrowserAllowed(tool.Name), enabled => access.SetBrowser(tool.Name, enabled))));
        }
        async Task Read()
        {
            load!.IsEnabled = forget!.IsEnabled = false;
            status.Text = "正在连接…"; status.Foreground = Paint.Brush("muted");
            try { await access.Connect(key.Password); Catalogue(); }
            catch (OperationCanceledException) { }
            catch (Exception failure) when (failure is InvalidOperationException or JsonException or IOException)
            { status.Text = failure is InvalidOperationException ? failure.Message : "未能保存或读取工具。"; status.Foreground = Paint.Brush("danger"); }
            finally { load.IsEnabled = forget.IsEnabled = true; }
        }

        var name = Copy.Assistant("runtime");
        var intro = Kit.Line(10, Kit.Text(name, Role.Label), Kit.Text(Copy.Assistant("beta"), Role.Caption, "muted"),
            Kit.TextAction(Copy.Assistant("download"), () => { _ = Windows.System.Launcher.LaunchUriAsync(new Uri(Product.RuntimeDownload)); }));
        page.Children.Add(Kit.Row("", Toggle(name, access.Enabled, enabled =>
        {
            access.SetEnabled(enabled);
            Catalogue();
            if (enabled && access.BrowserKey.Length > 0) { key.Password = access.BrowserKey; App.Watch(Read()); }
        }, intro)));
        options.Children.Add(Kit.Text("在 Local Runtime 里授权网页工具，填入客户端密钥。使用自己的模型服务时可调用。", Role.Caption, "muted", wrap: true));
        options.Children.Add(key);
        options.Children.Add(Kit.Line(16, load, forget));
        options.Children.Add(status);
        options.Children.Add(available);
        page.Children.Add(options);
        Catalogue();
    }

    private static void FillExternal(StackPanel list)
    {
        list.Children.Clear();
        var service = ExternalMcp.Shared;
        foreach (var server in service.Servers)
        {
            var count = service.Available.Count(tool => tool.Server.Id == server.Id);
            var summary = Kit.Column(3, Kit.Text(server.Name, Role.Label, wrap: true),
                Kit.Text(server.Enabled ? $"{server.Endpoint.Host} · {count} 个可用工具" : $"{server.Endpoint.Host} · 已停用", Role.Caption, "muted", wrap: true));
            list.Children.Add(Kit.Row("", summary, () => EditExternal(server, () => FillExternal(list))));
        }
        list.Children.Add(Kit.TextAction(Copy.Assistant("addExternal"), () => EditExternal(null, () => FillExternal(list))));
    }

    private static void EditExternal(ExternalMcpServer? server, Action refresh)
    {
        var title = server is null ? Copy.Assistant("addExternal") : "编辑外部 MCP";
        var name = Kit.Field(server?.Name ?? "", "例如 Context7", "服务器名称");
        var address = Kit.Field(server?.Endpoint.AbsoluteUri ?? "", "https://mcp.context7.com/mcp", "MCP 地址");
        var token = new PasswordBox { Password = server?.Token ?? "", PlaceholderText = "访问令牌（选填）", MinHeight = Paint.Number("size", "control") };
        AutomationProperties.SetName(token, "访问令牌（选填）");
        var enabled = new CheckBox { Content = "启用此服务器", IsChecked = server?.Enabled ?? true };
        var status = Kit.Text("", Role.Caption, "muted", wrap: true);
        var cancel = new CancellationTokenSource();
        var actions = Kit.Line(8, Kit.Action("取消", () => App.Window?.Close()));
        actions.HorizontalAlignment = HorizontalAlignment.Right;
        var content = Kit.Column(12, Pages.SheetHead(Pages.SheetTitle(title), () => App.Window?.Close()),
            name, address, token, enabled, status, actions);
        content.Padding = new Thickness(22, 20, 22, 18);
        Tap? save = null;
        async Task Save()
        {
            save!.IsEnabled = false;
            var cancelToken = cancel.Token;
            try
            {
                var next = ExternalMcpServer.Parse(server?.Id ?? Guid.NewGuid().ToString("N"), name.Text, address.Text, token.Password, enabled.IsChecked == true);
                status.Foreground = Paint.Brush("muted");
                status.Text = next.Enabled ? "正在加载可用工具…" : "";
                var found = next.Enabled ? await ExternalMcpConnection.Discover(next, cancelToken) : [];
                cancelToken.ThrowIfCancellationRequested();
                ExternalMcp.Shared.Save(next, found);
                App.Window?.Close();
                refresh();
            }
            catch (OperationCanceledException) when (cancelToken.IsCancellationRequested) { }
            catch (Exception failure) when (failure is InvalidOperationException or IOException or UnauthorizedAccessException)
            {
                status.Foreground = Paint.Brush("danger");
                status.Text = failure is InvalidOperationException ? failure.Message : "未能保存外部 MCP 设置。";
            }
            finally { save.IsEnabled = true; }
        }
        save = Kit.Action("保存", () => App.Watch(Save()), true);
        actions.Children.Add(save);
        if (server is not null)
        {
            foreach (var tool in ExternalMcp.Shared.Catalogue(server))
                content.Children.Insert(content.Children.Count - 2, Kit.Text(tool.Title, Role.Caption, "muted", wrap: true));
            var remove = Kit.TextAction("移除服务器", () =>
            {
                ExternalMcp.Shared.Remove(server);
                App.Window?.Close();
                refresh();
            }, colour: "danger");
            content.Children.Insert(content.Children.Count - 1, remove);
        }
        App.Window?.Sheet(content, 500, () => { cancel.Cancel(); cancel.Dispose(); });
    }

    private static void Heading(StackPanel page, string title)
    {
        var heading = Kit.Text(title, Role.Label, bold: true); heading.Margin = new Thickness(0, 20, 0, 6);
        page.Children.Add(heading);
    }

    private static Grid Toggle(string label, bool active, Action<bool> changed, FrameworkElement? content = null)
    {
        var row = new Grid { ColumnSpacing = 12 };
        row.ColumnDefinitions.Add(new ColumnDefinition());
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var words = content ?? Kit.Text(label, Role.Label, wrap: true); words.VerticalAlignment = VerticalAlignment.Center;
        row.Children.Add(words);
        var control = new ToggleSwitch { IsOn = active, OnContent = "", OffContent = "", MinWidth = 0 };
        AutomationProperties.SetName(control, label);
        control.Toggled += (_, _) => changed(control.IsOn);
        Grid.SetColumn(control, 1); row.Children.Add(control);
        return row;
    }
}
