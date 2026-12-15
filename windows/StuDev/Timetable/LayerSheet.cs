using StuDev.Data;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Timetable;

internal static class LayerSheet
{
    public static void Show(Campus campus) => App.Window?.Menu(Copy.Layer("title"), body =>
    {
        var prefs = campus.Preferences;
        body.Children.Add(Kit.Text(Copy.Layer("help"), Role.Label, "muted", wrap: true));
        OrderEditor.Append(body, CampusLine.LayerOrder, campus.Line?.Order ?? CampusLine.LayerOrder,
            campus.Line?.HiddenLayers ?? [], Copy.Layer, (order, hidden) =>
            {
                var previous = prefs.Get("layers", StorageJson.Default.ListString);
                if (!(previous ?? CampusLine.LayerOrder.ToList()).SequenceEqual(order))
                {
                    if (order.SequenceEqual(CampusLine.LayerOrder)) prefs.Change("layers", null);
                    else prefs.Set("layers", order, StorageJson.Default.ListString);
                }
                if (!hidden.SetEquals(prefs.Get("hiddenLayers", StorageJson.Default.ListString) ?? []))
                    prefs.Set("hiddenLayers", CampusLine.LayerOrder.Where(hidden.Contains).ToList(), StorageJson.Default.ListString);
            });
        body.Children.Add(Kit.Text(Copy.Layer("reminders"), Role.Label, "muted", wrap: true));
    });
}
