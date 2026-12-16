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
        page.Children.Add(Pages.Section(Copy.Assistant("campusTools")));
        foreach (var (group, items) in ToolMenu.For(Assistant.Shared.Tools))
        {
            var tools = new StackPanel { Visibility = Visibility.Collapsed };
            var title = Kit.Text(group, Role.Label, wrap: true);
            var enabledCount = Kit.Text("", Role.Caption, "muted");
            void Count() => enabledCount.Text = $"{items.Count(tool => access.CampusAllowed(tool.Name))} 项已启用";
            Count();
            page.Children.Add(Kit.Disclosure(group, false, open =>
                tools.Visibility = open ? Visibility.Visible : Visibility.Collapsed, Kit.Picks(title, enabledCount)));
            foreach (var tool in items)
                tools.Children.Add(Kit.ListRow(tool.Label, trailing: Kit.Switch(access.CampusAllowed(tool.Name), enabled => { access.SetCampus(tool.Name, enabled); Count(); }, tool.Label)));
            page.Children.Add(tools);
        }

        page.Children.Add(Pages.Section(Copy.Assistant("externalTools")));
        var external = new StackPanel();
        page.Children.Add(external);
        FillExternal(external);

        page.Children.Add(Pages.Section(Copy.Assistant("experiments")));
        var options = new StackPanel { Spacing = 8 };
        var status = new StatusView();
        var key = new PasswordBox { Password = access.BrowserKey };
        var credential = new FormField("Local Runtime 客户端密钥", key, "在 Local Runtime 里授权网页工具。使用自己的模型服务时可调用。");
        key.PasswordChanged += (_, _) => credential.Error = null;
        var available = new StackPanel();
        Tap? load = null, forget = null;
        load = Kit.TextAction("连接", () => App.Watch(Read()));
        forget = Kit.TextAction("移除密钥", () => { access.Disconnect(); key.Password = ""; Catalogue(); }, colour: "muted");
        void Catalogue()
        {
            options.Visibility = access.Enabled ? Visibility.Visible : Visibility.Collapsed;
            available.Children.Clear();
            forget!.Visibility = access.BrowserKey.Length == 0 ? Visibility.Collapsed : Visibility.Visible;
            if (access.BrowserKey.Length == 0) status.Clear();
            else if (access.Catalogue.Count == 0) status.Show(MessageKind.Empty, "暂无已授权的只读网页工具。");
            else status.Show(MessageKind.Success, $"已连接 · 已授权 {access.Catalogue.Count} 项工具");
            foreach (var tool in access.Catalogue)
                available.Children.Add(Kit.ListRow(tool.Title, trailing: Kit.Switch(access.BrowserAllowed(tool.Name), enabled => access.SetBrowser(tool.Name, enabled), tool.Title)));
        }
        async Task Read()
        {
            if (!access.Enabled || !load!.IsEnabled) return;
            if (string.IsNullOrWhiteSpace(key.Password))
            {
                credential.Error = "请填写客户端密钥。";
                key.Focus(FocusState.Programmatic);
                return;
            }
            load.IsEnabled = forget!.IsEnabled = key.IsEnabled = false;
            status.Show(MessageKind.Progress, "正在连接…");
            try { await access.Connect(key.Password); Catalogue(); }
            catch (OperationCanceledException) { status.Clear(); }
            catch (Exception failure) when (failure is InvalidOperationException or JsonException or IOException or HttpRequestException)
            { status.Show(MessageKind.Error, failure is InvalidOperationException ? failure.Message : "未能保存或读取工具。"); }
            finally { load.IsEnabled = forget.IsEnabled = key.IsEnabled = true; }
        }

        var name = Copy.Assistant("runtime");
        var download = Kit.TextAction(Copy.Assistant("download"), () => { _ = Windows.System.Launcher.LaunchUriAsync(new Uri(Product.RuntimeDownload)); });
        var toggle = Kit.Switch(access.Enabled, enabled =>
        {
            access.SetEnabled(enabled);
            Catalogue();
            if (enabled && access.BrowserKey.Length > 0) { key.Password = access.BrowserKey; App.Watch(Read()); }
        }, name);
        page.Children.Add(Kit.ListRow($"{name} · {Copy.Assistant("beta")}", trailing: Kit.Picks(download, toggle)));
        options.Children.Add(credential);
        options.Children.Add(Kit.Picks(load, forget));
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
            list.Children.Add(Kit.ListRow(server.Name, server.Enabled ? $"{server.Endpoint.Host} · {count} 个可用工具" : $"{server.Endpoint.Host} · 已停用",
                open: () => EditExternal(server, () => FillExternal(list))));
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
        var enabled = server?.Enabled ?? true;
        var status = new StatusView();
        var cancel = new CancellationTokenSource();
        var actions = Kit.Picks(Kit.TextAction("取消", () => App.Window?.Back(), colour: "muted"));
        actions.HorizontalAlignment = HorizontalAlignment.Right;
        var serverName = new FormField("服务器名称", name);
        var endpoint = new FormField("MCP 地址", address);
        name.TextChanged += (_, _) => serverName.Error = null;
        address.TextChanged += (_, _) => endpoint.Error = null;
        var toggle = Kit.Switch(enabled, state => enabled = state, "启用此服务器");
        var content = Kit.Column(12,
            serverName, endpoint,
            new FormField("访问令牌（选填）", token),
            Kit.ListRow("启用此服务器", trailing: toggle), status, actions);
        Tap? save = null, remove = null;
        async Task Save()
        {
            if (!save!.IsEnabled) return;
            status.Clear();
            if (string.IsNullOrWhiteSpace(name.Text)) { serverName.Error = "请填写服务器名称。"; name.Focus(FocusState.Programmatic); return; }
            if (string.IsNullOrWhiteSpace(address.Text)) { endpoint.Error = "请填写完整的 HTTPS MCP 地址。"; address.Focus(FocusState.Programmatic); return; }
            save.IsEnabled = name.IsEnabled = address.IsEnabled = token.IsEnabled = toggle.IsEnabled = false;
            if (remove is not null) remove.IsEnabled = false;
            var cancelToken = cancel.Token;
            try
            {
                var next = ExternalMcpServer.Parse(server?.Id ?? Guid.NewGuid().ToString("N"), name.Text, address.Text, token.Password, enabled);
                if (next.Enabled) status.Show(MessageKind.Progress, "正在加载可用工具…"); else status.Clear();
                var found = next.Enabled ? await ExternalMcpConnection.Discover(next, cancelToken) : [];
                cancelToken.ThrowIfCancellationRequested();
                ExternalMcp.Shared.Save(next, found);
                App.Window?.Close();
                refresh();
            }
            catch (OperationCanceledException) when (cancelToken.IsCancellationRequested) { }
            catch (Exception failure) when (failure is InvalidOperationException or IOException or UnauthorizedAccessException)
            {
                status.Show(MessageKind.Error, failure is InvalidOperationException ? failure.Message : "未能保存外部 MCP 设置。");
            }
            finally
            {
                save.IsEnabled = name.IsEnabled = address.IsEnabled = token.IsEnabled = toggle.IsEnabled = true;
                if (remove is not null) remove.IsEnabled = true;
            }
        }
        save = Kit.Action("保存", () => App.Watch(Save()), true);
        actions.Children.Add(save);
        if (server is not null)
        {
            foreach (var tool in ExternalMcp.Shared.Catalogue(server))
                content.Children.Insert(content.Children.Count - 2, Kit.Text(tool.Title, Role.Caption, "muted", wrap: true));
            remove = Kit.TextAction("移除服务器", async () =>
            {
                if (!await Kit.Confirm(content.XamlRoot, "移除服务器？", server.Name, "移除", "取消", destructive: true)) return;
                ExternalMcp.Shared.Remove(server);
                App.Window?.Close();
                refresh();
            }, colour: "danger");
            content.Children.Insert(content.Children.Count - 1, remove);
        }
        App.Window?.Sheet(title, content, 500, () => { cancel.Cancel(); cancel.Dispose(); });
    }

}
