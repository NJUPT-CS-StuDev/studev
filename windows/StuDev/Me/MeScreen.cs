using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Ai;
using StuDev.Ui;

namespace StuDev.Me;

/** Full-page account and model editors. Lightweight settings stay beside the avatar. */
public sealed partial class MeScreen : Screen
{
    private AccountScreen? account;
    private string section = "";

    public override void Shown(object? argument)
    {
        account?.Leave();
        section = argument is "models" or "tools" ? (string)argument : "account";
        App.Window?.AccountPages(section == "account");
        Draw();
        if (section == "account")
            account!.Shown(argument is Uri address ? System.Web.HttpUtility.ParseQueryString(address.Query)["tab"] : null);
    }

    private void Draw()
    {
        Children.Clear();
        if (section == "account")
        {
            account ??= new AccountScreen(() => { App.Open("timetable"); ProfileMenu.Open(); });
            Children.Add(account);
            return;
        }
        var title = Kit.Text(section == "models" ? "模型" : "工具", Role.Title);
        title.VerticalAlignment = VerticalAlignment.Center;
        var head = Kit.Line(10, Kit.Button("返回", () => App.Open("ai"), Icons.Back, iconOnly: true), title);
        head.Margin = new Thickness(0, 0, 0, 18);
        var page = Kit.Column(0, head);
        if (section == "models") ModelSettings.Fill(page, Draw); else ToolSettings.Fill(page);
        Children.Add(Pages.Frame(page, 680));
    }
}
