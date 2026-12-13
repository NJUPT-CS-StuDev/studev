using StuDev.World;

internal static class WorldDocumentTest
{
    internal static int Run()
    {
        const string origin = "https://studev.cn";
        var preview = new Uri(origin + "/world/next/?embed=app");
        var legacy = new Uri(origin + "/world/?embed=app");
        var cases = new (Uri Selected, string Target, bool Allowed)[]
        {
            (preview, origin + "/world/next/", true),
            (preview, "https://STUDEV.cn:443/world/next?embed=app#walk", true),
            (preview, origin + "/world/", false),
            (preview, origin + "/world/next/probe/", false),
            (preview, origin + "/world/x/../next/", false),
            (preview, origin + "/world/%6eext/", false),
            (preview, "http://studev.cn/world/next/", false),
            (preview, "https://other@studev.cn/world/next/", false),
            (preview, "https://studev.cn:8443/world/next/", false),
            (preview, "https://studev.cn.evil.test/world/next/", false),
            (legacy, origin + "/world/?embed=app#old", true),
            (legacy, origin + "/world/next/", false),
            (new Uri("http://127.0.0.1:34910/world/next/"), "http://127.0.0.1:34910/world/next/", true)
        };
        foreach (var item in cases)
            if (WorldDocument.Allows(item.Selected, item.Target) != item.Allowed)
                throw new InvalidOperationException($"Unexpected decision for {item.Target}");
        return cases.Length;
    }
}
