using FamilyDashboard.Core.Calendar;
using FamilyDashboard.Core.Fees;
using FamilyDashboard.Core.Goals;
using FamilyDashboard.Core.School;
using FamilyDashboard.Core.Tasks;
using FamilyDashboard.Core.Trips;
using Microsoft.Extensions.Logging;

namespace FamilyDashboard.Infrastructure.Calendar;

/// <summary>
/// Writes the events the app owns: deadlines (Family), fee due dates (Payments), booked trips (Family),
/// quarterly goal reviews (Family) and school terms (School). Failures are logged, never thrown at the user:
/// the background job retries anything left without an event id.
/// </summary>
public sealed class CalendarWriter(ICalendarGateway gateway, ILogger<CalendarWriter> log)
{
    /// <summary>An important task is an all-day event on the Family calendar; anything else has none.</summary>
    public async Task SyncTaskAsync(TaskItem task, CancellationToken ct = default)
    {
        try
        {
            var wanted = task.IsImportant && !task.IsDone && task.DueDate is not null;
            if (!wanted)
            {
                if (task.FamilyEventId is { } old)
                {
                    await gateway.DeleteAsync(CalendarKind.Family, old, ct);
                    task.FamilyEventId = null;
                }
                return;
            }
            var day = task.DueDate!.Value.ToDateTime(TimeOnly.MinValue);
            var members = new List<int> { task.AssigneeId };
            if (task.ChildTagId is { } c) members.Add(c);
            var saved = await gateway.UpsertAsync(new CalendarEvent
            {
                Id = task.FamilyEventId,
                Calendar = CalendarKind.Family,
                Title = "Deadline: " + task.Title,
                Start = day,
                End = day.AddDays(1),
                AllDay = true,
                MemberIds = members,
                Source = $"task:{task.Id}",
                Description = task.Notes,
            }, ct);
            task.FamilyEventId = saved.Id;
        }
        catch (Exception ex) { log.LogWarning(ex, "Could not write the deadline for task {Id}", task.Id); }
    }

    /// <summary>
    /// One event per fee on the Payments calendar, starting at the open cycle. Monthly and yearly fees are a
    /// repeating series; termly and one-off fees get a single event for the next due date, rewritten when paid.
    /// </summary>
    public async Task SyncFeeAsync(Fee fee, CancellationToken ct = default)
    {
        try
        {
            if (fee.IsArchived || fee.CurrentDue is null)
            {
                if (fee.PaymentsEventId is { } old)
                {
                    await gateway.DeleteAsync(CalendarKind.Payments, old, ct);
                    fee.PaymentsEventId = null;
                }
                return;
            }
            var due = fee.CurrentDue.Value.ToDateTime(TimeOnly.MinValue);
            var saved = await gateway.UpsertAsync(new CalendarEvent
            {
                Id = fee.PaymentsEventId,
                Calendar = CalendarKind.Payments,
                Title = $"{fee.Payee}: {FeeSchedule.Money(fee.Amount)} ({Fee.MethodName(fee.Method)}{(fee.IsAutoDebit ? ", auto-debit" : "")})",
                Start = due,
                End = due.AddDays(1),
                AllDay = true,
                MemberIds = fee.ChildTagId is { } c ? [c] : [],
                Source = $"fee:{fee.Id}",
                Description = string.IsNullOrWhiteSpace(fee.Purpose) ? null : fee.Purpose,
                Recurrence = RecurrenceFor(fee),
            }, ct);
            fee.PaymentsEventId = saved.Id;
        }
        catch (Exception ex) { log.LogWarning(ex, "Could not write the Payments event for fee {Id}", fee.Id); }
    }

    public static IReadOnlyList<string>? RecurrenceFor(Fee fee) => fee.Frequency switch
    {
        FeeFrequency.Monthly when (fee.DueDay ?? 1) >= 29 =>
            // Largest available day up to the due day: 31 → last day of every month.
            [$"RRULE:FREQ=MONTHLY;BYMONTHDAY={string.Join(',', Enumerable.Range(28, fee.DueDay!.Value - 27))};BYSETPOS=-1"],
        FeeFrequency.Monthly => [$"RRULE:FREQ=MONTHLY;BYMONTHDAY={fee.DueDay ?? 1}"],
        FeeFrequency.Yearly => ["RRULE:FREQ=YEARLY"],
        _ => null,
    };

    /// <summary>A booked trip is a multi-day event on the Family calendar.</summary>
    public async Task SyncTripAsync(Trip trip, CancellationToken ct = default)
    {
        try
        {
            var wanted = trip.Status == TripStatus.Booked && trip.Start is not null && trip.End is not null;
            if (!wanted)
            {
                if (trip.FamilyEventId is { } old && trip.Status != TripStatus.Done)
                {
                    await gateway.DeleteAsync(CalendarKind.Family, old, ct);
                    trip.FamilyEventId = null;
                }
                return;
            }
            var saved = await gateway.UpsertAsync(new CalendarEvent
            {
                Id = trip.FamilyEventId,
                Calendar = CalendarKind.Family,
                Title = $"Trip: {trip.Name}",
                Location = trip.Destination,
                Start = trip.Start!.Value.ToDateTime(TimeOnly.MinValue),
                End = trip.End!.Value.AddDays(1).ToDateTime(TimeOnly.MinValue),
                AllDay = true,
                MemberIds = trip.Travellers.Select(t => t.MemberId).ToList(),
                Source = $"trip:{trip.Id}",
            }, ct);
            trip.FamilyEventId = saved.Id;
        }
        catch (Exception ex) { log.LogWarning(ex, "Could not write the event for trip {Id}", trip.Id); }
    }

    public async Task<string?> WriteGoalReviewAsync(DateOnly date, CancellationToken ct = default)
    {
        try
        {
            var day = date.ToDateTime(TimeOnly.MinValue);
            var saved = await gateway.UpsertAsync(new CalendarEvent
            {
                Calendar = CalendarKind.Family,
                Title = "Family goals review",
                Description = "Open Goals in the Family Dashboard and tick off what's done.",
                Start = day, End = day.AddDays(1), AllDay = true,
                Source = $"goal-review:{date:yyyy-MM-dd}",
            }, ct);
            return saved.Id;
        }
        catch (Exception ex)
        {
            log.LogWarning(ex, "Could not write the goal review for {Date}", date);
            return null;
        }
    }

    public async Task<bool> SyncSchoolPeriodAsync(SchoolPeriod p, CancellationToken ct = default)
    {
        try
        {
            var saved = await gateway.UpsertAsync(new CalendarEvent
            {
                Id = p.SchoolEventId,
                Calendar = CalendarKind.School,
                Title = p.Name,
                Start = p.Start.ToDateTime(TimeOnly.MinValue),
                End = p.End.AddDays(1).ToDateTime(TimeOnly.MinValue),
                AllDay = true,
                Source = $"school:{p.Year}:{p.Name}",
            }, ct);
            p.SchoolEventId = saved.Id;
            return true;
        }
        catch (Exception ex)
        {
            log.LogWarning(ex, "Could not write school period {Name}", p.Name);
            return false;
        }
    }
}
