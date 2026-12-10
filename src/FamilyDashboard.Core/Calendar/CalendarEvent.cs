namespace FamilyDashboard.Core.Calendar;

public enum CalendarKind { Family, School, Payments, Holidays }

/// <summary>An event as the app sees it. Times are Singapore local.</summary>
public sealed record CalendarEvent
{
    public string? Id { get; init; }
    public CalendarKind Calendar { get; init; }
    public string Title { get; init; } = "";
    public DateTime Start { get; init; }
    /// <summary>Exclusive. For all-day events, the day after the last day.</summary>
    public DateTime End { get; init; }
    public bool AllDay { get; init; }
    public string? Location { get; init; }
    public string? Description { get; init; }
    /// <summary>Member ids tagged on the event. Empty = everyone.</summary>
    public IReadOnlyList<int> MemberIds { get; init; } = [];
    /// <summary>What in the app owns this event, e.g. "task:42", "fee:7". Null for events made in Google Calendar.</summary>
    public string? Source { get; init; }
    /// <summary>RFC 5545 rules such as "RRULE:FREQ=MONTHLY;BYMONTHDAY=14".</summary>
    public IReadOnlyList<string>? Recurrence { get; init; }
    /// <summary>For an instance of a recurring event: the series id.</summary>
    public string? RecurringEventId { get; init; }

    public bool IsForEveryone => MemberIds.Count == 0;
    public DateOnly StartDate => DateOnly.FromDateTime(Start);
    public DateOnly LastDate => AllDay ? DateOnly.FromDateTime(End).AddDays(-1) : DateOnly.FromDateTime(End.AddTicks(-1));

    public bool Covers(DateOnly day) => day >= StartDate && day <= LastDate;
}

/// <summary>Reads and writes the Family, School, Payments and Holidays calendars.</summary>
public interface ICalendarGateway
{
    /// <summary>Events overlapping [from, to), recurring events expanded into instances.</summary>
    Task<IReadOnlyList<CalendarEvent>> ListAsync(DateOnly from, DateOnly to, IReadOnlyCollection<CalendarKind> calendars, CancellationToken ct = default);

    /// <summary>Creates the event when Id is null, else replaces it. Returns the stored event.</summary>
    Task<CalendarEvent> UpsertAsync(CalendarEvent ev, CancellationToken ct = default);

    Task DeleteAsync(CalendarKind calendar, string id, CancellationToken ct = default);

    /// <summary>Updates only the member tags of an event (used by the tag editor).</summary>
    Task SetMembersAsync(CalendarKind calendar, string id, IReadOnlyList<int> memberIds, CancellationToken ct = default);

    /// <summary>True when the gateway can reach the calendars (used for status in Settings).</summary>
    Task<bool> CanReachAsync(CalendarKind calendar, CancellationToken ct = default);
}

public static class EventTags
{
    public const string MembersKey = "fd_members";
    public const string SourceKey = "fd_source";

    public static string Format(IEnumerable<int> ids) => string.Join(',', ids.Order());

    public static IReadOnlyList<int> Parse(string? value) =>
        string.IsNullOrWhiteSpace(value) ? [] :
        value.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
             .Select(s => int.TryParse(s, out var i) ? i : -1).Where(i => i > 0).Distinct().ToList();
}
