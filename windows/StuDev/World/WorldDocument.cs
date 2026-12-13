namespace StuDev.World;

internal static class WorldDocument
{
    internal static bool IsSelectable(string path) => path is "/world/" or "/world/next/";

    internal static bool SameOrigin(Uri origin, Uri target) =>
        string.IsNullOrEmpty(target.UserInfo) && target.Scheme == origin.Scheme
        && string.Equals(target.IdnHost, origin.IdnHost, StringComparison.OrdinalIgnoreCase)
        && target.Port == origin.Port;

    internal static bool Allows(Uri selected, string? candidate)
    {
        // Match the original path too: Uri can normalize dot segments away.
        if (candidate == null || !Uri.TryCreate(candidate, UriKind.Absolute, out var target)
            || !SameOrigin(selected, target) || !IsSelectable(selected.AbsolutePath)) return false;
        int authority = candidate.IndexOf("://", StringComparison.Ordinal);
        if (authority < 0) return false;
        int start = candidate.IndexOfAny(new[] { '/', '?', '#', '\\' }, authority + 3);
        if (start < 0 || candidate[start] != '/') return false;
        int end = candidate.IndexOfAny(new[] { '?', '#' }, start);
        string path = end < 0 ? candidate[start..] : candidate[start..end];
        return path == selected.AbsolutePath || path == selected.AbsolutePath.TrimEnd('/');
    }
}
