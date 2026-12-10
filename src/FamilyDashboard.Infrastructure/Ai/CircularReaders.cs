using System.Globalization;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using FamilyDashboard.Core.Circulars;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace FamilyDashboard.Infrastructure.Ai;

/// <summary>
/// Reads a school circular with Gemini. The model returns JSON matching a fixed schema; every field is then
/// checked, and anything that doesn't parse is left empty for the adult to fill in on the review screen.
/// </summary>
public sealed class GeminiCircularReader(HttpClient http, IOptions<GeminiOptions> options, ILogger<GeminiCircularReader> log) : ICircularReader
{
    private readonly GeminiOptions _o = options.Value;

    public Task<CircularReading> ReadImageAsync(byte[] image, string contentType, CircularContext context, CancellationToken ct = default) =>
        ReadAsync(new JsonObject { ["inline_data"] = new JsonObject { ["mime_type"] = contentType, ["data"] = Convert.ToBase64String(image) } }, context, ct);

    public Task<CircularReading> ReadTextAsync(string text, CircularContext context, CancellationToken ct = default) =>
        ReadAsync(new JsonObject { ["text"] = "Circular text:\n" + text }, context, ct);

    private async Task<CircularReading> ReadAsync(JsonObject contentPart, CircularContext context, CancellationToken ct)
    {
        var body = new JsonObject
        {
            ["contents"] = new JsonArray(new JsonObject
            {
                ["role"] = "user",
                ["parts"] = new JsonArray(new JsonObject { ["text"] = Prompt(context) }, contentPart),
            }),
            ["generationConfig"] = new JsonObject
            {
                ["temperature"] = 0,
                ["responseMimeType"] = "application/json",
                ["responseSchema"] = JsonNode.Parse(Schema),
            },
        };
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{_o.Endpoint.TrimEnd('/')}/models/{_o.Model}:generateContent")
        {
            Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"),
        };
        request.Headers.Add("x-goog-api-key", _o.ApiKey);
        using var response = await http.SendAsync(request, ct);
        var payload = await response.Content.ReadAsStringAsync(ct);
        if (!response.IsSuccessStatusCode)
        {
            log.LogWarning("Gemini returned {Status}: {Body}", (int)response.StatusCode, payload.Length > 500 ? payload[..500] : payload);
            throw new CircularReadException("The circular couldn't be read right now. Try again, or type the details in.");
        }
        var text = JsonNode.Parse(payload)?["candidates"]?[0]?["content"]?["parts"]?[0]?["text"]?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(text)) throw new CircularReadException("Nothing readable was found. Try a sharper photo with the whole page in view.");
        return Parse(text, context);
    }

    public static string Prompt(CircularContext c)
    {
        var children = string.Join("; ", c.Children.Select(k => k.SchoolLevel is { } l ? $"{k.Name} ({l})" : k.Name));
        return $"""
            You read school circulars for a family in Singapore and return one event as JSON.
            Today is {c.Today:dddd d MMMM yyyy}. Dates in Singapore are written day first (10/12 is 10 December).
            The children are: {children}. Set "child" to one of these names only if the circular is clearly for that child
            (for example it names their level or class); otherwise null.
            "title" is a short event name (under 60 characters) a parent would put in a calendar.
            Use 24-hour HH:mm for times and yyyy-MM-dd for dates. If a value is not stated, use null. Never guess a date.
            "actions" lists what a parent must do, each either a "task" (e.g. return a consent form, with its due date)
            or a "fee" (e.g. pay an excursion fee, with amount in SGD and due date).
            """;
    }

    private const string Schema = """
        {
          "type": "OBJECT",
          "properties": {
            "title": { "type": "STRING", "nullable": true },
            "date": { "type": "STRING", "nullable": true, "description": "yyyy-MM-dd" },
            "startTime": { "type": "STRING", "nullable": true, "description": "HH:mm" },
            "endTime": { "type": "STRING", "nullable": true, "description": "HH:mm" },
            "child": { "type": "STRING", "nullable": true },
            "location": { "type": "STRING", "nullable": true },
            "actions": {
              "type": "ARRAY",
              "items": {
                "type": "OBJECT",
                "properties": {
                  "kind": { "type": "STRING", "enum": ["task", "fee"] },
                  "title": { "type": "STRING" },
                  "dueDate": { "type": "STRING", "nullable": true },
                  "amount": { "type": "NUMBER", "nullable": true }
                },
                "required": ["kind", "title"]
              }
            }
          },
          "required": ["title", "date", "actions"]
        }
        """;

    private sealed record Raw(
        [property: JsonPropertyName("title")] string? Title,
        [property: JsonPropertyName("date")] string? Date,
        [property: JsonPropertyName("startTime")] string? StartTime,
        [property: JsonPropertyName("endTime")] string? EndTime,
        [property: JsonPropertyName("child")] string? Child,
        [property: JsonPropertyName("location")] string? Location,
        [property: JsonPropertyName("actions")] List<RawAction>? Actions);

    private sealed record RawAction(
        [property: JsonPropertyName("kind")] string? Kind,
        [property: JsonPropertyName("title")] string? Title,
        [property: JsonPropertyName("dueDate")] string? DueDate,
        [property: JsonPropertyName("amount")] decimal? Amount);

    /// <summary>Checks every field. Unknown children, bad dates and negative amounts become null.</summary>
    public static CircularReading Parse(string json, CircularContext context)
    {
        Raw? raw;
        try { raw = JsonSerializer.Deserialize<Raw>(json); }
        catch (JsonException) { throw new CircularReadException("The reply couldn't be understood. Try again."); }
        if (raw is null) throw new CircularReadException("Nothing readable was found.");
        var child = context.Children.Select(c => c.Name).FirstOrDefault(n => string.Equals(n, raw.Child?.Trim(), StringComparison.OrdinalIgnoreCase));
        return new CircularReading
        {
            Title = string.IsNullOrWhiteSpace(raw.Title) ? null : raw.Title.Trim()[..Math.Min(raw.Title.Trim().Length, 120)],
            Date = ParseDate(raw.Date),
            StartTime = ParseTime(raw.StartTime),
            EndTime = ParseTime(raw.EndTime),
            Child = child,
            Location = string.IsNullOrWhiteSpace(raw.Location) ? null : raw.Location.Trim(),
            Actions = (raw.Actions ?? []).Where(a => !string.IsNullOrWhiteSpace(a.Title)).Take(5).Select(a => new CircularAction
            {
                Kind = string.Equals(a.Kind, "fee", StringComparison.OrdinalIgnoreCase) ? CircularActionKind.Fee : CircularActionKind.Task,
                Title = a.Title!.Trim(),
                DueDate = ParseDate(a.DueDate),
                Amount = a.Amount is > 0 and < 100000 ? Math.Round(a.Amount.Value, 2) : null,
            }).ToList(),
        };
    }

    private static DateOnly? ParseDate(string? s) =>
        DateOnly.TryParseExact(s?.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;

    private static TimeOnly? ParseTime(string? s) =>
        TimeOnly.TryParseExact(s?.Trim(), ["HH:mm", "H:mm"], CultureInfo.InvariantCulture, DateTimeStyles.None, out var t) ? t : null;
}

public sealed class CircularReadException(string message) : Exception(message);

/// <summary>Demo mode: returns a believable reading without calling any service.</summary>
public sealed class DemoCircularReader : ICircularReader
{
    public async Task<CircularReading> ReadImageAsync(byte[] image, string contentType, CircularContext context, CancellationToken ct = default)
    {
        await Task.Delay(1200, ct);
        return Sample(context);
    }

    public async Task<CircularReading> ReadTextAsync(string text, CircularContext context, CancellationToken ct = default)
    {
        await Task.Delay(600, ct);
        return Sample(context);
    }

    private static CircularReading Sample(CircularContext c)
    {
        var child = c.Children.FirstOrDefault(k => k.SchoolLevel?.Contains("P5", StringComparison.OrdinalIgnoreCase) == true).Name
                    ?? c.Children.FirstOrDefault().Name;
        var monday = c.Today.AddDays(((int)DayOfWeek.Monday - (int)c.Today.DayOfWeek + 7) % 7 + 14);
        return new CircularReading
        {
            Title = "P5 orientation for parents",
            Date = monday,
            StartTime = new TimeOnly(7, 30),
            EndTime = new TimeOnly(9, 0),
            Child = child,
            Location = "School hall",
            Actions = [new CircularAction { Kind = CircularActionKind.Task, Title = "Return consent form", DueDate = c.Today.AddDays(8) }],
        };
    }
}
