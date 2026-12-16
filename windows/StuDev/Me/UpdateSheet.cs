using StuDev.Ui;
using StuDev.World;

namespace StuDev.Me;

internal static class UpdateSheet
{
    public static void Check(Campus campus) => Show(campus, false);
    public static void Required(Campus campus) => Show(campus, true);

    private static void Show(Campus campus, bool required)
    {
        if (App.Window is not { } window) return;
        var status = new StatusView();
        var closed = false;
        var title = required ? "请更新 StuDev" : PersonalMenu.Find("profile", "updates").Label;
        window.Sheet(title, status, 440, () => closed = true);
        CheckNow();

        async void CheckNow()
        {
            status.Show(MessageKind.Progress, required ? "正在检查可读取新版校园数据的应用版本。" : "正在检查应用和校园数据的版本。");
            var before = campus.Repository?.Release.Version;
            var app = await Updates.Check();
            if (!required) await campus.Refresh();
            if (closed) return;
            var versions = $"StuDev {Updates.Version} · 数据 {campus.Repository?.Release.Version ?? "—"}";
            var fresh = campus.Repository?.Release.Version != before;
            if (app == Updates.Outcome.Ready)
                status.Show(MessageKind.Success, (fresh ? "校园数据已更新。" : "") + $"新版本 {Updates.Ready} 已准备好，重启后即可使用。",
                    "立即重启更新", () => { window.Close(); Updates.RestartNow(); });
            else if (required || campus.AppRequired)
                status.Show(MessageKind.Warning, "请安装新版本以使用最新的校园数据。班级和设置都会保留。", "打开下载页", Download);
            else if (app == Updates.Outcome.Offline || campus.UpdateError != null)
                status.Show(MessageKind.Error, (campus.UpdateError ?? "无法连接更新服务，仍可使用已保存的校园数据。") + "\n" + versions, "重试", CheckNow);
            else if (app == Updates.Outcome.NotInstalled)
                status.Show(MessageKind.Information, $"{versions}\n当前运行的是便携版。请到下载页获取新版本。", "打开下载页", Download);
            else status.Show(MessageKind.Success, (fresh ? "校园数据已更新" : "已是最新") + "\n" + versions);
        }
    }
    private static async void Download() => await Windows.System.Launcher.LaunchUriAsync(new Uri($"{Data.Repository.Site}/download/"));
}
