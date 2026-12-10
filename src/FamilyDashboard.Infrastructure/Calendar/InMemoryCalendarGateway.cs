using System.Collections.Concurrent;
using FamilyDashboard.Core.Calendar;

namespace FamilyDashboard.Infrastructure.Calendar;

/// <summary>
/// Demo mode and tests: a calendar held in memory. Understands the simple recurrence rules the app writes
/// (monthly by day, monthly last-day, yearly).
/// </summary>
public sealed class InMemoryCalendarGateway : ICalendarGateway
{
    private readonly ConcurrentDictionary<string, CalendarEvent> _events = new();
    private int _next;

    public Task<IReadOnlyList<CalendarEvent>> ListAsync(DateOnly from, DateOnly to, IReadOnlyCollection<CalendarKind> calendars, CancellationToken ct = default)
    {
        var start = from.ToDateTime(TimeOnly.MinValue);
        var end = to.ToDateTime(TimeOnly.MinValue);
        var result = new List<CalendarEvent>();
        foreach (var ev in _events.Values.Where(e => calendars.Contains(e.Calendar)))
        {
            if (ev.Recurrence is { Count: > 0 } rules)
                result.AddRange(Expand(ev, rules[0], start, end));
            else if (ev.Start < end && ev.End > start)
                result.Add(ev);
        }
        return Task.FromResult<IReadOnlyList<CalendarEvent>>(result.OrderBy(e => e.Start).ThenBy(e => e.Title).ToList());
    }

    public Task<CalendarEvent> UpsertAsync(CalendarEvent ev, CancellationToken ct = default)
    {
        var id = ev.Id ?? $"mem{Interlocked.Increment(ref _next)}";
        var stored = ev with { Id = id };
        _events[id] = stored;
        return Task.FromResult(stored);
    }

    public Task DeleteAsync(CalendarKind calendar, string id, CancellationToken ct = default)
    {
        _events.TryRemove(SeriesId(id), out _);
        return Task.CompletedTask;
    }

    public Task SetMembersAsync(CalendarKind calendar, string id, IReadOnlyList<int> memberIds, CancellationToken ct = default)
    {
        var key = SeriesId(id);
        if (_events.TryGetValue(key, out var ev)) _events[key] = ev with { MemberIds = memberIds };
        return Task.CompletedTask;
    }

    public Task<bool> CanReachAsync(CalendarKind calendar, CancellationToken ct = default) => Task.FromResult(true);

    private static string SeriesId(string id) => id.Split('_')[0];

    private static IEnumerable<CalendarEvent> Expand(CalendarEvent ev, string rule, DateTime from, DateTime to)
    {
        var parts = rule.Replace("RRULE:", "").Split(';').Select(p => p.Split('=')).Where(p => p.Length == 2)
            .ToDictionary(p => p[0], p => p[1]);
        var length = ev.End - ev.Start;
        var cursor = ev.Start;
        for (var i = 0; i < 400 && cursor < to; i++)
        {
            if (cursor + length > from)
                yield return ev with { Id = $"{ev.Id}_{cursor:yyyyMMdd}", Start = cursor, End = cursor + length, RecurringEventId = ev.Id, Recurrence = null };
            cursor = parts.GetValueOrDefault("FREQ") switch
            {
                "YEARLY" => cursor.AddYears(1),
                "WEEKLY" => cursor.AddDays(7),
                "DAILY" => cursor.AddDays(1),
                _ => NextMonthly(cursor, parts.GetValueOrDefault("BYMONTHDAY")),
            };
        }
    }

    private static DateTime NextMonthly(DateTime current, string? byMonthDay)
    {
        var next = new DateTime(current.Year, current.Month, 1).AddMonths(1);
        var wanted = byMonthDay?.Split(',').Select(int.Parse).Max() ?? current.Day;
        var day = Math.Min(wanted, DateTime.DaysInMonth(next.Year, next.Month));
        return next.AddDays(day - 1).Add(current.TimeOfDay);
    }
}
