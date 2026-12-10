using FamilyDashboard.Core.Calendar;
using FamilyDashboard.Core.Safety;
using FamilyDashboard.Core.School;
using FamilyDashboard.Infrastructure.Calendar;
using FamilyDashboard.Infrastructure.Data;
using FamilyDashboard.Infrastructure.Live;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace FamilyDashboard.Infrastructure.Services;

public sealed record CalendarView(IReadOnlyList<CalendarEvent> Events, bool Reachable, DateTime? StaleSinceUtc);

/// <summary>The calendar as the screens see it: all four calendars, with a fallback to the last good copy.</summary>
public sealed class CalendarAppService(
    ICalendarGateway gateway, CalendarWriter writer, IDbContextFactory<AppDbContext> dbf,
    ChangeNotifier notifier, LastGoodCalendar lastGood, ILogger<CalendarAppService> log)
{
    public static readonly CalendarKind[] All = [CalendarKind.Family, CalendarKind.School, CalendarKind.Payments, CalendarKind.Holidays];

    public async Task<CalendarView> RangeAsync(DateOnly from, DateOnly to, CancellationToken ct = default)
    {
        try
        {
            var events = await gateway.ListAsync(from, to, All, ct);
            lastGood.Store(from, to, events);
            return new CalendarView(events, true, null);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning(ex, "Calendar read failed for {From}–{To}", from, to);
            var (events, at) = lastGood.Get(from, to);
            return new CalendarView(events, false, at);
        }
    }

    public async Task<CalendarEvent> AddAsync(CalendarEvent ev, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(ev.Title)) throw new InvalidOperationException("Give the event a title.");
        SensitiveNumberGuard.Ensure(ev.Description, "Notes");
        var saved = await gateway.UpsertAsync(ev, ct);
        notifier.Publish(Topics.Calendar);
        return saved;
    }

    /// <summary>Changes who an event is for. For a repeating event, the whole series is tagged.</summary>
    public async Task SetMembersAsync(CalendarEvent ev, IReadOnlyList<int> memberIds, CancellationToken ct = default)
    {
        if (ev.Calendar == CalendarKind.Holidays) throw new InvalidOperationException("Public holidays can't be tagged.");
        var id = ev.RecurringEventId ?? ev.Id ?? throw new InvalidOperationException("This event has no id.");
        await gateway.SetMembersAsync(ev.Calendar, id, memberIds, ct);
        notifier.Publish(Topics.Calendar);
    }

    public async Task DeleteAsync(CalendarEvent ev, CancellationToken ct = default)
    {
        if (ev.Source is not null) throw new InvalidOperationException("This event belongs to a task, fee or trip. Change it there.");
        if (ev.Id is null || ev.Calendar == CalendarKind.Holidays) return;
        await gateway.DeleteAsync(ev.Calendar, ev.RecurringEventId ?? ev.Id, ct);
        notifier.Publish(Topics.Calendar);
    }

    public async Task<Dictionary<CalendarKind, bool>> StatusAsync(CancellationToken ct = default)
    {
        var result = new Dictionary<CalendarKind, bool>();
        foreach (var k in All) result[k] = await gateway.CanReachAsync(k, ct);
        return result;
    }

    public async Task<List<SchoolPeriod>> SchoolPeriodsAsync(CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        return await db.SchoolPeriods.AsNoTracking().OrderBy(p => p.Start).ToListAsync(ct);
    }

    /// <summary>Writes a year's terms and holidays to the School calendar. Safe to run again: existing events are updated.</summary>
    public async Task<int> ImportSchoolYearAsync(int year, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var periods = await db.SchoolPeriods.Where(p => p.Year == year).OrderBy(p => p.Start).ToListAsync(ct);
        if (periods.Count == 0 && year == 2027)
        {
            db.SchoolPeriods.AddRange(SchoolCalendar.Moe2027());
            await db.SaveChangesAsync(ct);
            periods = await db.SchoolPeriods.Where(p => p.Year == year).OrderBy(p => p.Start).ToListAsync(ct);
        }
        var written = 0;
        foreach (var p in periods)
            if (await writer.SyncSchoolPeriodAsync(p, ct)) written++;
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Calendar);
        return written;
    }
}

/// <summary>Keeps the last calendar read so screens still show something when Google can't be reached.</summary>
public sealed class LastGoodCalendar
{
    private readonly object _gate = new();
    private readonly List<(DateTime At, CalendarEvent Ev)> _events = [];

    public void Store(DateOnly from, DateOnly to, IReadOnlyList<CalendarEvent> events)
    {
        lock (_gate)
        {
            _events.RemoveAll(e => e.Ev.LastDate >= from && e.Ev.StartDate < to);
            var now = DateTime.UtcNow;
            _events.AddRange(events.Select(e => (now, e)));
            if (_events.Count > 5000) _events.RemoveRange(0, _events.Count - 5000);
        }
    }

    public (IReadOnlyList<CalendarEvent> Events, DateTime? At) Get(DateOnly from, DateOnly to)
    {
        lock (_gate)
        {
            var hits = _events.Where(e => e.Ev.LastDate >= from && e.Ev.StartDate < to).ToList();
            return (hits.Select(h => h.Ev).DistinctBy(e => (e.Id, e.Start)).OrderBy(e => e.Start).ToList(), hits.Count == 0 ? null : hits.Min(h => h.At));
        }
    }
}
