using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Serialization.Metadata;
using StuDev.Data;

namespace StuDev.Timetable.Personal;

/** One length-prefixed JSON request and an optional document. The kernel never receives a path. */
public static partial class Reader
{
    [LibraryImport("studev_core", EntryPoint = "studev_run")]
    private static unsafe partial nint Run(byte* input, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_free")]
    private static partial void Free(nint response, int length);

    internal static unsafe T Read<T>(JsonTypeInfo<T> type, Action<Utf8JsonWriter> write, byte[]? document = null)
    {
        using var input = new MemoryStream();
        input.Position = 4;
        using (var json = new Utf8JsonWriter(input))
        {
            json.WriteStartObject();
            write(json);
            json.WriteEndObject();
        }
        BinaryPrimitives.WriteInt32LittleEndian(input.GetBuffer(), (int)input.Length - 4);
        if (document != null) input.Write(document);
        nint output;
        fixed (byte* start = input.GetBuffer()) output = Run(start, (int)input.Length);
        if (output == 0) throw new InvalidDataException("文件读取失败，未更改日程。");
        var size = Marshal.ReadInt32(output);
        try
        {
            var bytes = new ReadOnlySpan<byte>((void*)(output + 4), size);
            if (bytes.StartsWith("{\"error\":"u8))
            {
                var reader = new Utf8JsonReader(bytes);
                reader.Read(); reader.Read(); reader.Read();
                throw new InvalidDataException(reader.GetString());
            }
            return JsonSerializer.Deserialize(bytes, type) ?? throw new InvalidDataException("日程读取失败。");
        }
        finally { Free(output, size + 4); }
    }

    public static string LabPrompt(string term, string? klass) =>
        Read(StorageJson.Default.CalendarDocument, writer =>
        {
            writer.WriteString("kind", "labprompt");
            writer.WriteString("term", term);
            writer.WriteString("class", klass);
        }).Text;

    public static ImportDraft ParseLabs(string input, TeachingTerm semester, List<TeachingPeriod> periods, Plan before) =>
        Read(StorageJson.Default.ImportDraft, writer =>
        {
            writer.WriteString("kind", "labs");
            writer.WriteString("term", semester.Term);
            writer.WriteString("at", DateTime.UtcNow.ToString("O"));
            writer.WritePropertyName("semester");
            JsonSerializer.Serialize(writer, semester, FactsJson.Default.TeachingTerm);
            writer.WritePropertyName("periods");
            JsonSerializer.Serialize(writer, periods, FactsJson.Default.ListTeachingPeriod);
            writer.WritePropertyName("previous");
            JsonSerializer.Serialize(writer, before, StorageJson.Default.Plan);
        }, System.Text.Encoding.UTF8.GetBytes(input));

    public static ImportDraft Parse(byte[] bytes, bool exams, string term, Plan before)
    {
        var now = DateTime.UtcNow.ToString("O");
        void Request(Utf8JsonWriter writer)
        {
            writer.WriteString("kind", exams ? "exams" : "courses");
            writer.WriteString("term", term);
            writer.WriteString("at", now);
            writer.WritePropertyName("previous");
            JsonSerializer.Serialize(writer, before, StorageJson.Default.Plan);
        }
        return Read(StorageJson.Default.ImportDraft, Request, bytes);
    }

    public static async Task<ImportDraft> Open(string path, bool exams, string term, Plan before)
    {
        await using var file = File.OpenRead(path);
        if (file.Length > 5 * 1024 * 1024) throw new InvalidDataException("文件过大，请只导出本人的单学期记录。");
        var bytes = new byte[file.Length];
        await file.ReadExactlyAsync(bytes);
        return await Task.Run(() => Parse(bytes, exams, term, before));
    }

    public static Plan Attend(Plan previous, IEnumerable<Exam> exams, bool attending) =>
        Read(StorageJson.Default.Plan, writer =>
        {
            writer.WriteString("kind", "attend");
            writer.WritePropertyName("previous");
            JsonSerializer.Serialize(writer, previous, StorageJson.Default.Plan);
            writer.WriteStartObject("choices");
            foreach (var exam in exams)
            {
                writer.WriteStartObject(exam.Id);
                writer.WriteBoolean("attend", attending);
                if ((exam.Review?.Revision ?? exam.Revisit?.Revision) is { } revision) writer.WriteString("revision", revision);
                writer.WriteEndObject();
            }
            writer.WriteEndObject();
        });

    public static Plan ForgetExams(Plan previous) =>
        Read(StorageJson.Default.Plan, writer =>
        {
            writer.WriteString("kind", "forgetexams");
            writer.WritePropertyName("previous");
            JsonSerializer.Serialize(writer, previous, StorageJson.Default.Plan);
        });

    public static Plan Manual(string term, Plan previous, int? index, Seat? seat) =>
        Read(StorageJson.Default.Plan, writer =>
        {
            writer.WriteString("kind", "manual");
            writer.WriteString("term", term);
            writer.WritePropertyName("previous");
            JsonSerializer.Serialize(writer, previous, StorageJson.Default.Plan);
            if (index is int i) writer.WriteNumber("index", i);
            if (seat != null)
            {
                writer.WritePropertyName("seat");
                JsonSerializer.Serialize(writer, seat, StorageJson.Default.Seat);
            }
        });

    public static Plan Review(string term, Plan previous, Exam exam, ExamPlaceTime? slot) =>
        Read(StorageJson.Default.Plan, writer =>
        {
            writer.WriteString("kind", "review");
            writer.WriteString("term", term);
            writer.WriteString("id", exam.Id);
            writer.WritePropertyName("previous");
            JsonSerializer.Serialize(writer, previous, StorageJson.Default.Plan);
            if (slot != null)
            {
                var revision = exam.Review?.Revision ?? throw new InvalidDataException("考试安排有变，请重新核对。");
                var choice = new ExamConfirmation(DateTime.UtcNow.ToString("O"), revision, slot);
                writer.WritePropertyName("choice");
                JsonSerializer.Serialize(writer, choice, StorageJson.Default.ExamConfirmation);
            }
        });

    public static Related Related(List<TeachingMeeting> meetings, List<Exam> exams, List<Exam>? catalog = null) =>
        Read(FactsJson.Default.Related, writer =>
        {
            writer.WriteString("kind", "related");
            writer.WritePropertyName("meetings");
            JsonSerializer.Serialize(writer, meetings, FactsJson.Default.ListTeachingMeeting);
            writer.WritePropertyName("exams");
            JsonSerializer.Serialize(writer, exams, FactsJson.Default.ListExam);
            if (catalog == null) return;
            writer.WritePropertyName("catalog");
            JsonSerializer.Serialize(writer, catalog, FactsJson.Default.ListExam);
        });

    public static async Task<Projection> Project(Repository repo, Plan plan, ScheduleReads reads, List<Exam>? reference = null)
    {
        if (plan.Courses == null && plan.Exams == null) return Projection.Empty;
        async Task<byte[]> Rows(string path)
        {
            var bytes = await repo.Bytes(path);
            using var input = JsonDocument.Parse(bytes);
            if (input.RootElement.ValueKind != JsonValueKind.Array) throw new InvalidDataException();
            return bytes;
        }
        var exams = plan.Exams != null && repo.ExamTerm is { } key
            ? await reads.Read(ScheduleSource.ExamLinks, () => Rows($"exams/{key}/exams.json")) : null;
        var stamp = exams == null ? null : await reads.Read(ScheduleSource.ExamLinks, () => repo.ExamRecord(null));
        var meetings = plan.Courses != null
            ? await reads.Read(ScheduleSource.CourseLinks, async () => await Rows($"{await repo.TimetableRoot()}/meetings.json")) : null;
        return await Task.Run(() => Project(plan, exams, meetings, reference) with { Checked = stamp?.Checked });
    }

    public static Projection Project(Plan plan, byte[]? exams, byte[]? meetings, List<Exam>? reference = null) =>
        Read(FactsJson.Default.Projection, writer =>
        {
            writer.WriteString("kind", "project");
            if (plan.Exams is { } own)
            {
                writer.WritePropertyName("personal");
                JsonSerializer.Serialize(writer, own, StorageJson.Default.ExamPlan);
                if (reference != null)
                {
                    writer.WritePropertyName("reference");
                    JsonSerializer.Serialize(writer, reference, FactsJson.Default.ListExam);
                }
            }
            if (plan.Courses is { } classes)
            {
                writer.WritePropertyName("lessons");
                JsonSerializer.Serialize(writer, classes.Rows, StorageJson.Default.ListLesson);
            }
            if (exams != null) { writer.WritePropertyName("exams"); writer.WriteRawValue(exams, skipInputValidation: true); }
            if (meetings != null) { writer.WritePropertyName("meetings"); writer.WriteRawValue(meetings, skipInputValidation: true); }
        });
}
