// A document as docstream reads it, drawn natively: the same reading of Markdown as the web's Document.tsx and Android's
// Doc.kt, over the same Rust kernel. Formulas and diagrams the kernel laid out are drawn from its outlines and paths,
// so they look alike everywhere. A diagram still being written shows as its source until it is whole.
using System.Text.Json.Nodes;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Markup;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using Microsoft.UI.Xaml.Shapes;
using StuDev.Kernels.Docstream;
using StuDev.Ui;
using Windows.Storage.Streams;
using TextDecorations = Windows.UI.Text.TextDecorations;

namespace StuDev.Ai;

public static class Doc
{
    private static readonly Dictionary<string, string> Alerts = new() { ["note"] = "说明", ["tip"] = "提示", ["important"] = "重要", ["warning"] = "注意", ["caution"] = "小心" };
    private static readonly Dictionary<string, JsonObject> Formulas = new();
    private static readonly Dictionary<string, JsonObject?> Diagrams = new();
    private const double TextMiddle = 0.32;
    /** The smallest a diagram is drawn, as a share of its size: its 14px words stay about 10px. */
    private const double Smallest = 0.72;

    public static List<JsonObject> BlocksOf(string update) => JsonNode.Parse(update)!["blocks"]!.AsArray().Select(b => b!.AsObject()).ToList();
    public static List<JsonObject> Read(string text) { using var stream = new DocStream(); stream.Push(text); return BlocksOf(stream.Finish()); }

    private static string Type(JsonNode n) => (string)n["type"]!;
    private static string Str(JsonNode n, string key) => n[key]?.GetValue<string>() ?? "";
    private static List<JsonNode> List(JsonNode n, string key) => n[key]?.AsArray().Select(x => x!).ToList() ?? [];

    public static FrameworkElement Make(List<JsonObject> blocks, bool live = false, Action<string>? link = null, Func<string, Task<byte[]?>>? image = null, string? anchor = null)
    {
        var column = new StackPanel { Spacing = 10 };
        for (var i = 0; i < blocks.Count; i++) column.Children.Add(Block(blocks[i]["block"]!, link, live && i == blocks.Count - 1, image));
        if (anchor is not null) FollowAnchor(column, anchor);
        return column;
    }

    /** An addressed heading follows asynchronous layout until the reader takes over this document's scroller. */
    private static void FollowAnchor(FrameworkElement document, string anchor)
    {
        ScrollViewer? viewport = null;
        FrameworkElement? heading = null;
        var queued = false;
        PointerEventHandler pointer = null!;
        KeyEventHandler key = null!;
        pointer = (_, _) => Stop();
        key = (_, _) => Stop();

        void Stop()
        {
            if (viewport is null) return;
            viewport.LayoutUpdated -= Layout;
            viewport.RemoveHandler(UIElement.PointerPressedEvent, pointer);
            viewport.RemoveHandler(UIElement.PointerWheelChangedEvent, pointer);
            viewport.RemoveHandler(UIElement.KeyDownEvent, key);
            viewport = null;
            heading = null;
        }

        void Layout(object? sender, object args)
        {
            if (viewport is null || heading is null || queued) return;
            queued = true;
            document.DispatcherQueue.TryEnqueue(() =>
            {
                queued = false;
                if (viewport?.Content is not UIElement content || heading is null) return;
                var top = heading.TransformToVisual(content).TransformPoint(default).Y;
                var offset = Math.Clamp(top, 0, viewport.ScrollableHeight);
                if (Math.Abs(viewport.VerticalOffset - offset) > .5) viewport.ChangeView(null, offset, null, true);
            });
        }

        document.Loaded += (_, _) =>
        {
            Stop();
            heading = FindAnchor(document, anchor);
            if (heading is null) return;
            for (var parent = VisualTreeHelper.GetParent(document); parent is not null; parent = VisualTreeHelper.GetParent(parent))
                if (parent is ScrollViewer scroll) { viewport = scroll; break; }
            if (viewport is null) return;
            viewport.LayoutUpdated += Layout;
            viewport.AddHandler(UIElement.PointerPressedEvent, pointer, true);
            viewport.AddHandler(UIElement.PointerWheelChangedEvent, pointer, true);
            viewport.AddHandler(UIElement.KeyDownEvent, key, true);
            Layout(null, EventArgs.Empty);
        };
        document.Unloaded += (_, _) => Stop();
    }

    private static FrameworkElement? FindAnchor(DependencyObject parent, string anchor)
    {
        if (parent is FrameworkElement element && element.Tag is string id && id == anchor) return element;
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(parent); i++)
            if (FindAnchor(VisualTreeHelper.GetChild(parent, i), anchor) is { } found) return found;
        return null;
    }

    /** Inline content: its text, with display formulas and, when images can be loaded, images on lines of their own. */
    private static FrameworkElement Content(List<JsonNode> inlines, double size, bool bold, Action<string>? link, Func<string, Task<byte[]?>>? image, bool caret = false)
    {
        var hasMedia = inlines.Any(i => (Type(i) == "math" && i["display"]?.GetValue<bool>() == true) || (image is not null && Type(i) == "image"));
        if (!hasMedia) return Text(inlines, size, bold, link, caret);
        var column = new StackPanel { Spacing = 6 }; var run = new List<JsonNode>();
        void Flush() { if (run.Any(r => Type(r) != "text" || Str(r, "text").Trim().Length > 0)) column.Children.Add(Text(run, size, bold, link)); run = []; }
        foreach (var inline in inlines)
        {
            if (Type(inline) == "math" && inline["display"]?.GetValue<bool>() == true) { Flush(); column.Children.Add(MathBlock(Str(inline, "tex"))); }
            else if (image is not null && Type(inline) == "image") { Flush(); column.Children.Add(PictureBlock(Str(inline, "src"), Str(inline, "alt"), image)); }
            else run.Add(inline);
        }
        Flush();
        return column;
    }

    private static FrameworkElement Block(JsonNode block, Action<string>? link, bool writing, Func<string, Task<byte[]?>>? image = null)
    {
        switch (Type(block))
        {
            case "paragraph": return Content(List(block, "inlines"), 16, false, link, image, writing);
            case "heading":
            {
                var heading = Text(List(block, "inlines"), (int)block["level"]! switch { 1 => 20, 2 => 18, _ => 16.5 }, true, link, writing);
                heading.Tag = (string)block["anchor"]!;
                return heading;
            }
            case "quote":
            {
                var inner = new StackPanel { Spacing = 8 };
                foreach (var b in List(block, "blocks")) inner.Children.Add(Block(b, link, false, image));
                return new Border { BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(3, 0, 0, 0), Padding = new Thickness(12, 0, 0, 0), Child = inner };
            }
            case "alert":
            {
                var kind = Str(block, "kind");
                var tone = kind switch { "tip" => "free", "important" => "shop", "warning" => "warning", "caution" => "danger", _ => "brand" };
                var inner = new StackPanel { Spacing = 6 };
                inner.Children.Add(Kit.Text(Alerts.GetValueOrDefault(kind) ?? "", Role.Label, tone, bold: true));
                foreach (var b in List(block, "blocks")) inner.Children.Add(Block(b, link, false, image));
                return new Border { CornerRadius = new CornerRadius(10), BorderBrush = Paint.Brush(tone), BorderThickness = new Thickness(3, 0, 0, 0), Background = Paint.Faded(tone, .08), Padding = new Thickness(14, 10, 14, 10), Child = inner };
            }
            case "list":
            {
                var ordered = (bool)block["ordered"]!; var start = (long)block["start"]!;
                var column = new StackPanel { Spacing = 4 };
                var items = List(block, "items");
                for (var at = 0; at < items.Count; at++)
                {
                    var item = items[at];
                    var row = new Grid { ColumnSpacing = 8 };
                    row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(22) }); row.ColumnDefinitions.Add(new ColumnDefinition());
                    FrameworkElement mark = item["checked"] is JsonValue c && c.TryGetValue<bool>(out var on)
                        ? new Border { Width = 14, Height = 14, CornerRadius = new CornerRadius(4), Margin = new Thickness(0, 6, 0, 0), Background = on ? Paint.Brush("brand") : Paint.Clear, BorderBrush = on ? Paint.Brush("brand") : Paint.Brush("faint"), BorderThickness = new Thickness(1.5) }
                        : Kit.Text(ordered ? $"{start + at}." : "•", Role.Body, "muted");
                    mark.HorizontalAlignment = HorizontalAlignment.Right; mark.VerticalAlignment = VerticalAlignment.Top;
                    row.Children.Add(mark);
                    var inner = new StackPanel { Spacing = 4 };
                    foreach (var b in List(item, "blocks")) inner.Children.Add(Block(b, link, false, image));
                    Grid.SetColumn(inner, 1); row.Children.Add(inner);
                    column.Children.Add(row);
                }
                return column;
            }
            case "code":
            {
                var source = Str(block, "text");
                if (Str(block, "language") == "mermaid" && !writing && Diagram(source) is { } drawn) return DiagramView(drawn);
                var head = new Grid { Background = Paint.Brush("surfaceSunken"), Padding = new Thickness(12, 4, 8, 4) };
                head.ColumnDefinitions.Add(new ColumnDefinition()); head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                head.Children.Add(Kit.Text(Str(block, "language") is { Length: > 0 } language ? language : "代码", Role.Caption, "muted"));
                var copy = new Tap { Content = Kit.Text("复制", Role.Caption, "muted") };
                copy.Click += (_, _) =>
                {
                    var data = new Windows.ApplicationModel.DataTransfer.DataPackage(); data.SetText(source);
                    Windows.ApplicationModel.DataTransfer.Clipboard.SetContent(data); ((TextBlock)copy.Content).Text = "已复制";
                };
                Grid.SetColumn(copy, 1); head.Children.Add(copy);
                var code = new TextBlock { Text = source, FontFamily = Kit.Mono, FontSize = 13, LineHeight = 20, Foreground = Paint.Brush("ink"), IsTextSelectionEnabled = true, Margin = new Thickness(12) };
                var body = new ScrollViewer { Content = code, HorizontalScrollBarVisibility = ScrollBarVisibility.Auto, HorizontalScrollMode = ScrollMode.Auto, VerticalScrollMode = ScrollMode.Disabled, VerticalScrollBarVisibility = ScrollBarVisibility.Disabled };
                return new Border { CornerRadius = new CornerRadius(10), BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(1), Child = Kit.Column(0, head, body) };
            }
            case "math": return MathBlock(Str(block, "tex"));
            case "table":
            {
                // Every cell at the column docstream gives, spanning its rows and columns. Each column as wide as its widest
                // cell within reason, a spanning cell widening the columns it covers when they are too narrow for it.
                var head = block["head"]!.AsArray().Count;
                var rows = block["head"]!.AsArray().Concat(block["body"]!.AsArray()).Select(r => r!.AsArray().Select(c => c!).ToList()).ToList();
                var columns = block["columns"]!.GetValue<int>();
                int Span(JsonNode cell, string key) => cell[key]?.GetValue<int>() ?? 1;
                string Plain(List<JsonNode> inlines) => string.Concat(inlines.Select(i => Type(i) switch { "text" or "code" => Str(i, "text"), "math" => Str(i, "tex"), "break" => "\n", _ => Plain(List(i, "children")) }));
                int Wants(JsonNode cell)
                {
                    var inlines = List(cell, "inlines");
                    var text = (Plain(inlines).Split('\n').Max(l => (int?)l.Length) ?? 0) * 15 + 28;
                    return image is not null && inlines.Any(i => Type(i) == "image") ? Math.Max(text, 200) : text;
                }
                var cells = rows.SelectMany((row, r) => row.Select(cell => (cell, row: r, column: cell["column"]!.GetValue<int>(), down: Span(cell, "rowSpan"), across: Span(cell, "colSpan")))).ToList();
                var widths = Enumerable.Repeat(72, columns).ToArray();
                foreach (var c in cells.Where(c => c.across == 1)) widths[c.column] = Math.Max(widths[c.column], Math.Clamp(Wants(c.cell), 72, 240));
                foreach (var c in cells.Where(c => c.across > 1))
                {
                    var end = Math.Min(columns, c.column + c.across);
                    var shortBy = Math.Min(Wants(c.cell), 240 * c.across) - Enumerable.Range(c.column, end - c.column).Sum(i => widths[i]);
                    if (shortBy > 0) for (var i = c.column; i < end; i++) widths[i] += shortBy / c.across;
                }
                var grid = new Grid();
                foreach (var width in widths) grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(width) });
                foreach (var _ in rows) grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
                foreach (var c in cells)
                {
                    var header = c.cell["header"]?.GetValue<bool>() == true || c.row < head;
                    var content = Content(List(c.cell, "inlines"), 14, header, link, image);
                    if (content is RichTextBlock text) text.TextAlignment = (string?)c.cell["align"] switch { "center" => TextAlignment.Center, "right" => TextAlignment.Right, _ => TextAlignment.Left };
                    var ground = new Border
                    {
                        Background = header ? Paint.Brush("surfaceSunken") : Paint.Clear, BorderBrush = Paint.Brush("line"), Padding = new Thickness(12, 8, 12, 8), Child = content,
                        BorderThickness = new Thickness(0, 0, c.column + c.across < columns ? 1 : 0, c.row + c.down < rows.Count ? 1 : 0),
                    };
                    Grid.SetRow(ground, c.row); Grid.SetColumn(ground, c.column); Grid.SetRowSpan(ground, c.down); Grid.SetColumnSpan(ground, c.across);
                    grid.Children.Add(ground);
                }
                var scroll = new ScrollViewer { Content = grid, HorizontalScrollBarVisibility = ScrollBarVisibility.Auto, HorizontalScrollMode = ScrollMode.Auto, VerticalScrollMode = ScrollMode.Disabled, VerticalScrollBarVisibility = ScrollBarVisibility.Disabled };
                return new Border { CornerRadius = new CornerRadius(10), BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(1), Child = scroll, HorizontalAlignment = HorizontalAlignment.Left };
            }
            case "rule": return Kit.Hairline();
            default: return Kit.Text(Str(block, "text"), Role.Label, "muted", wrap: true);
        }
    }

    /** Inline text: strong, emphasis, struck, marked, code, formulas set in the line, links. */
    private static RichTextBlock Text(List<JsonNode> inlines, double size, bool bold = false, Action<string>? link = null, bool caret = false)
    {
        var block = new RichTextBlock { FontSize = size, LineHeight = size * 1.625, Foreground = Paint.Brush("ink"), IsTextSelectionEnabled = true, TextWrapping = TextWrapping.Wrap, FontWeight = bold ? FontWeights.SemiBold : FontWeights.Normal };
        var paragraph = new Paragraph();
        void Walk(List<JsonNode> items, InlineCollection into)
        {
            foreach (var inline in items)
                switch (Type(inline))
                {
                    case "text": into.Add(new Run { Text = Str(inline, "text") }); break;
                    case "strong": { var s = new Span { FontWeight = FontWeights.SemiBold }; Walk(List(inline, "children"), s.Inlines); into.Add(s); break; }
                    case "emphasis": { var s = new Span { FontStyle = Windows.UI.Text.FontStyle.Italic }; Walk(List(inline, "children"), s.Inlines); into.Add(s); break; }
                    case "strike": { var s = new Span { TextDecorations = TextDecorations.Strikethrough }; Walk(List(inline, "children"), s.Inlines); into.Add(s); break; }
                    case "highlight": { var s = new Span { Foreground = Paint.Brush("warning"), FontWeight = FontWeights.SemiBold }; Walk(List(inline, "children"), s.Inlines); into.Add(s); break; }
                    case "superscript": case "subscript":
                    {
                        var s = new Span { FontSize = size * .72 }; Typography.SetVariants(s, Type(inline) == "superscript" ? FontVariants.Superscript : FontVariants.Subscript);
                        Walk(List(inline, "children"), s.Inlines); into.Add(s); break;
                    }
                    case "code": into.Add(new InlineUIContainer { Child = new Border { Background = Paint.Brush("surfaceSunken"), CornerRadius = new CornerRadius(5), Padding = new Thickness(4, 0, 4, 1), Margin = new Thickness(1, 0, 1, -4),
                        Child = new TextBlock { Text = Str(inline, "text"), FontFamily = Kit.Mono, FontSize = size * .88, Foreground = Paint.Brush("ink") } } }); break;
                    case "math": into.Add(new InlineUIContainer { Child = Formula(Str(inline, "tex"), inline["display"]?.GetValue<bool>() == true, size) }); break;
                    case "link":
                    {
                        var href = Str(inline, "href");
                        var h = new Hyperlink { Foreground = Paint.Brush("brand"), UnderlineStyle = UnderlineStyle.Single };
                        h.Click += (_, _) => { if (Uri.TryCreate(href, UriKind.Absolute, out _) || href.StartsWith('/')) App.OpenLink(href); else if (link is not null) link(href); else App.OpenLink(href); };
                        Walk(List(inline, "children"), h.Inlines); into.Add(h); break;
                    }
                    case "image": into.Add(new Run { Text = $"［图片：{Str(inline, "alt")}］", Foreground = Paint.Brush("muted") }); break;
                    case "break": into.Add(new LineBreak()); break;
                }
        }
        Walk(inlines, paragraph.Inlines);
        if (caret) paragraph.Inlines.Add(new Run { Text = " ●", Foreground = Paint.Brush("ink") });
        block.Blocks.Add(paragraph);
        return block;
    }

    private static Geometry Path(string data) => (Geometry)XamlBindingHelper.ConvertValue(typeof(Geometry), data);

    private static JsonObject FormulaOf(string tex, bool display)
    {
        var key = (display ? "D" : "T") + tex;
        if (!Formulas.TryGetValue(key, out var formula)) Formulas[key] = formula = JsonNode.Parse(DocstreamNativeMethods.Math(tex, display))!.AsObject();
        return formula;
    }

    /** A formula drawn at `em` pixels to the em, its baseline `baseline` from the top, from the kernel's outlines. */
    private static Canvas Draw(JsonObject f, double em, double baseline, double width, double height, string tex)
    {
        var canvas = new Canvas { Width = Math.Max(1, width), Height = Math.Max(1, height) };
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(canvas, tex);
        var glyphs = f["glyphs"]!.AsObject();
        foreach (var item in f["items"]!.AsArray())
        {
            double N(string k) => (double)item![k]!;
            switch ((string)item!["type"]!)
            {
                case "glyph":
                {
                    var scale = N("scale") * em;
                    var path = new Microsoft.UI.Xaml.Shapes.Path { Data = Path((string)glyphs[((int)item["id"]!).ToString()]!), Fill = Paint.Brush("ink"),
                        RenderTransform = new CompositeTransform { ScaleX = scale, ScaleY = scale, TranslateX = N("x") * em, TranslateY = baseline - N("y") * em } };
                    canvas.Children.Add(path); break;
                }
                case "rule":
                {
                    var rect = new Rectangle { Width = Math.Max(.5, N("width") * em), Height = Math.Max(.5, N("height") * em), Fill = Paint.Brush("ink") };
                    Canvas.SetLeft(rect, N("x") * em); Canvas.SetTop(rect, baseline - N("y") * em); canvas.Children.Add(rect); break;
                }
                case "text":
                {
                    var size = N("size") * em;
                    var t = new TextBlock { Text = (string)item["text"]!, FontSize = size, Foreground = Paint.Brush("ink") };
                    Canvas.SetLeft(t, N("x") * em); Canvas.SetTop(t, baseline - N("y") * em - size * .8); canvas.Children.Add(t); break;
                }
            }
        }
        return canvas;
    }

    private static FrameworkElement Formula(string tex, bool display, double size)
    {
        var f = FormulaOf(tex, display);
        double width = (double)f["width"]!, height = (double)f["height"]!, depth = (double)f["depth"]!;
        var line = 2 * Math.Max(height - TextMiddle, depth + TextMiddle);
        var canvas = Draw(f, size, line * size / 2 + TextMiddle * size, width * size, line * size, tex);
        canvas.Margin = new Thickness(0, 0, 0, -(line * size / 2 - size * .32));
        return canvas;
    }

    private static FrameworkElement MathBlock(string tex)
    {
        var f = FormulaOf(tex, true); var em = 16 * 1.08;
        double width = (double)f["width"]!, height = (double)f["height"]!, depth = (double)f["depth"]!;
        var canvas = Draw(f, em, height * em, width * em, (height + depth) * em, tex);
        canvas.HorizontalAlignment = HorizontalAlignment.Center;
        return new ScrollViewer { Content = canvas, HorizontalScrollBarVisibility = ScrollBarVisibility.Auto, HorizontalScrollMode = ScrollMode.Auto, VerticalScrollMode = ScrollMode.Disabled, VerticalScrollBarVisibility = ScrollBarVisibility.Disabled, Padding = new Thickness(0, 4, 0, 4) };
    }

    private static JsonObject? Diagram(string source)
    {
        if (!Diagrams.TryGetValue(source, out var laid)) Diagrams[source] = laid = DocstreamNativeMethods.Diagram(source) is { } json ? JsonNode.Parse(json)!.AsObject() : null;
        return laid;
    }

    /** A diagram fitted to the width, never larger than laid out, never smaller than `Smallest`; past that it scrolls. */
    private static FrameworkElement DiagramView(JsonObject d)
    {
        double x = (double)d["x"]!, y = (double)d["y"]!, width = (double)d["width"]!, height = (double)d["height"]!;
        var canvas = new Canvas { Width = width, Height = height };
        // What the diagram is called and shows, for someone who cannot see it; never its source read aloud.
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(canvas, Str(d, "title"));
        if (d["description"]?.GetValue<string>() is { } description) Microsoft.UI.Xaml.Automation.AutomationProperties.SetFullDescription(canvas, description);
        foreach (var item in d["items"]!.AsArray())
        {
            if ((string)item!["type"]! == "path")
            {
                var fill = (string?)item["fill"];
                var stroke = (double)item["stroke"]!;
                var shape = new Microsoft.UI.Xaml.Shapes.Path
                {
                    Data = Path((string)item["d"]!), Fill = fill == "soft" ? Paint.Faded("ink", .06) : fill == "solid" ? Paint.Brush("ink") : null,
                    Stroke = stroke > 0 ? Paint.Brush("ink") : null, StrokeThickness = stroke, StrokeLineJoin = PenLineJoin.Round, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round,
                    RenderTransform = new TranslateTransform { X = -x, Y = -y },
                };
                if (item["dash"]?.GetValue<bool>() == true && stroke > 0) shape.StrokeDashArray = [5 / stroke, 4 / stroke];
                canvas.Children.Add(shape);
            }
            else
            {
                var size = (double)item["size"]!;
                var text = new TextBlock { Text = (string)item["text"]!, FontSize = size, Foreground = Paint.Brush("ink"), FontWeight = item["bold"]?.GetValue<bool>() == true ? FontWeights.SemiBold : FontWeights.Normal };
                text.Measure(new Windows.Foundation.Size(double.PositiveInfinity, double.PositiveInfinity));
                Canvas.SetLeft(text, (double)item["x"]! - x - text.DesiredSize.Width / 2); Canvas.SetTop(text, (double)item["y"]! - y - text.DesiredSize.Height / 2);
                canvas.Children.Add(text);
            }
        }
        var box = new Viewbox { Child = canvas, Stretch = Stretch.Uniform, HorizontalAlignment = HorizontalAlignment.Center, Width = width * Smallest, Height = height * Smallest };
        var scroll = new ScrollViewer { Content = box, HorizontalScrollBarVisibility = ScrollBarVisibility.Auto, HorizontalScrollMode = ScrollMode.Auto, VerticalScrollMode = ScrollMode.Disabled, VerticalScrollBarVisibility = ScrollBarVisibility.Disabled };
        // The frame is as wide as the answer; the drawing fits it, and scrolls inside it once it would be too small.
        var frame = new Grid();
        frame.Children.Add(scroll);
        frame.SizeChanged += (_, e) => { var fit = Math.Clamp(e.NewSize.Width / width, Smallest, 1); box.Width = width * fit; box.Height = height * fit; };
        return frame;
    }

    private static FrameworkElement PictureBlock(string src, string alt, Func<string, Task<byte[]?>> loader)
    {
        var box = new Border { CornerRadius = new CornerRadius(8), Background = Paint.Brush("surface"), Padding = new Thickness(4), HorizontalAlignment = HorizontalAlignment.Stretch };
        var fallback = Kit.Text($"正在加载图片 {alt}…", Role.Caption, "muted", wrap: true);
        box.Child = fallback;
        _ = LoadPicture(src, alt, loader, box);
        return box;
    }

    private static async Task LoadPicture(string src, string alt, Func<string, Task<byte[]?>> loader, Border host)
    {
        try
        {
            var bytes = await loader(src);
            if (bytes is null || bytes.Length == 0) { host.Child = Kit.Text($"［图片：{(alt.Length > 0 ? alt : src)}］", Role.Caption, "muted", wrap: true); return; }
            var stream = new InMemoryRandomAccessStream();
            using (var writer = new DataWriter(stream.GetOutputStreamAt(0)))
            {
                writer.WriteBytes(bytes);
                await writer.StoreAsync();
                await writer.FlushAsync();
            }
            stream.Seek(0);
            var bmp = new BitmapImage();
            await bmp.SetSourceAsync(stream);
            var img = new Microsoft.UI.Xaml.Controls.Image { Source = bmp, Stretch = Stretch.Uniform, MaxHeight = 620, HorizontalAlignment = HorizontalAlignment.Center };
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(img, alt);
            host.Background = new SolidColorBrush(Windows.UI.Color.FromArgb(255, 255, 255, 255));
            host.Child = img;
        }
        catch
        {
            host.Child = Kit.Text($"［图片：{(alt.Length > 0 ? alt : src)}］", Role.Caption, "muted", wrap: true);
        }
    }
}
