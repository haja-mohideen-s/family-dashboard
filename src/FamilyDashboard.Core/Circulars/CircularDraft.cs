namespace FamilyDashboard.Core.Circulars;

public enum DraftStatus { Draft, Saved, Discarded }

/// <summary>What the AI read from a circular. Unsure fields stay null and are highlighted for the adult.</summary>
public sealed record CircularReading
{
    public string? Title { get; init; }
    public DateOnly? Date { get; init; }
    public TimeOnly? StartTime { get; init; }
    public TimeOnly? EndTime { get; init; }
    /// <summary>A child's name as it appears in the app, or null.</summary>
    public string? Child { get; init; }
    public string? Location { get; init; }
    public IReadOnlyList<CircularAction> Actions { get; init; } = [];
}

public enum CircularActionKind { Task, Fee }

public sealed record CircularAction
{
    public CircularActionKind Kind { get; init; }
    public string Title { get; init; } = "";
    public DateOnly? DueDate { get; init; }
    public decimal? Amount { get; init; }
}

public class CircularDraft
{
    public int Id { get; set; }
    public int CreatedById { get; set; }
    /// <summary>The reading as JSON. The photo itself is never stored.</summary>
    public string ExtractedJson { get; set; } = "{}";
    public DraftStatus Status { get; set; }
    public DateTime CreatedAtUtc { get; set; }
}

public sealed record CircularContext(DateOnly Today, IReadOnlyList<(string Name, string? SchoolLevel)> Children);

/// <summary>Turns a photo or pasted text of a school circular into a draft reading.</summary>
public interface ICircularReader
{
    Task<CircularReading> ReadImageAsync(byte[] image, string contentType, CircularContext context, CancellationToken ct = default);
    Task<CircularReading> ReadTextAsync(string text, CircularContext context, CancellationToken ct = default);
}
