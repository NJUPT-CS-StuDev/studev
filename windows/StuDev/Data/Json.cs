// Every shape StuDev reads or writes as JSON, known at build time, so serialization needs no reflection and the app
// compiles ahead of time: the data release in snake_case, and what this device keeps in camelCase.
using System.Text.Json.Serialization;
using StuDev.Map;
using StuDev.Me;
using StuDev.World;
using StuDev.Timetable.Personal;

namespace StuDev.Data;

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.SnakeCaseLower, DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull)]
[JsonSerializable(typeof(DataRelease))]
[JsonSerializable(typeof(CampusGuide))]
[JsonSerializable(typeof(TeachingTerm))]
[JsonSerializable(typeof(Projection))]
[JsonSerializable(typeof(Related))]
[JsonSerializable(typeof(List<TeachingPeriod>))]
[JsonSerializable(typeof(List<TeachingClass>))]
[JsonSerializable(typeof(ClassSchedule))]
[JsonSerializable(typeof(List<TeachingMeeting>))]
[JsonSerializable(typeof(RoomIndex))]
[JsonSerializable(typeof(System.Text.Json.Nodes.JsonObject))]
[JsonSerializable(typeof(RoomDay))]
[JsonSerializable(typeof(List<CourseMaterials>))]
[JsonSerializable(typeof(Dictionary<string, MorningRun>))]
[JsonSerializable(typeof(List<Lab>))]
[JsonSerializable(typeof(CalendarFile))]
[JsonSerializable(typeof(ExamIndex))]
[JsonSerializable(typeof(ClassExams))]
[JsonSerializable(typeof(List<Exam>))]
[JsonSerializable(typeof(LabIndex))]
[JsonSerializable(typeof(ClassLabs))]
[JsonSerializable(typeof(List<Place>))]
[JsonSerializable(typeof(Dictionary<string, OpeningRecord>))]
[JsonSerializable(typeof(CampusModel))]
[JsonSerializable(typeof(KnowledgeIndex))]
[JsonSerializable(typeof(List<CurriculumCourse>))]
public sealed partial class FactsJson : JsonSerializerContext;

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true, DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull)]
[JsonSerializable(typeof(List<Lesson>))]
[JsonSerializable(typeof(List<Seat>))]
[JsonSerializable(typeof(ExamConfirmation))]
[JsonSerializable(typeof(LocalPlan))]
[JsonSerializable(typeof(Remote))]
[JsonSerializable(typeof(Plan))]
[JsonSerializable(typeof(ImportDraft))]
[JsonSerializable(typeof(List<TaskSuggestion>))]
[JsonSerializable(typeof(IEnumerable<CalendarEntry>))]
[JsonSerializable(typeof(CalendarDocument))]
[JsonSerializable(typeof(List<PersonalTask>))]
[JsonSerializable(typeof(PersonalTask))]
[JsonSerializable(typeof(Dictionary<string, TimetableEdits>))]
[JsonSerializable(typeof(LabChoices))]
[JsonSerializable(typeof(Dictionary<string, Dictionary<string, bool>>))]
[JsonSerializable(typeof(Dictionary<string, EventChoice>))]
[JsonSerializable(typeof(Dictionary<string, RunSettings>))]
[JsonSerializable(typeof(List<string>))]
[JsonSerializable(typeof(string))]
[JsonSerializable(typeof(List<Channel>))]
[JsonSerializable(typeof(List<Ai.TaskProposal>))]
[JsonSerializable(typeof(StoredAccount))]
[JsonSerializable(typeof(AccountUser))]
[JsonSerializable(typeof(AccountState))]
[JsonSerializable(typeof(List<AccountDevice>))]
public sealed partial class StorageJson : JsonSerializerContext;
