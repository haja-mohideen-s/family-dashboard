using FamilyDashboard.Core.Calendar;
using FamilyDashboard.Core.Fees;
using FamilyDashboard.Core.Goals;
using FamilyDashboard.Core.Members;
using FamilyDashboard.Core.School;
using FamilyDashboard.Core.Tasks;
using FamilyDashboard.Core.Time;
using FamilyDashboard.Core.Trips;

namespace FamilyDashboard.Infrastructure.Services;

public sealed record FeeDue(Fee Fee, FeeState State);

public sealed record GoalStep(Goal Goal, Milestone Milestone);

public sealed record HomeModel(
    DateTime NowLocal,
    DateOnly Today,
    string? SchoolLine,
    IReadOnlyList<Member> Members,
    IReadOnlyList<CalendarEvent> AllDayToday,
    IReadOnlyList<CalendarEvent> TimedToday,
    IReadOnlyList<TaskItem> DueTodayOrOverdue,
    IReadOnlyList<TaskItem> Deadlines,
    IReadOnlyList<FeeDue> FeesThisWeek,
    GoalStep? NextMilestone,
    Trip? NextTrip,
    int NextTripOpenItems,
    bool CalendarReachable,
    DateTime? CalendarStaleSinceUtc);

/// <summary>Everything the Home screen and wall mode show, read in one go.</summary>
public sealed class HomeService(
    MemberService members, CalendarAppService calendar, TaskService tasks, FeeService fees,
    GoalService goals, TripService trips, TimeProvider clock)
{
    public async Task<HomeModel> BuildAsync(CancellationToken ct = default)
    {
        var now = SgTime.Now(clock);
        var today = DateOnly.FromDateTime(now);
        var nowUtc = clock.GetUtcNow().UtcDateTime;

        var family = await members.AllAsync(ct);
        var view = await calendar.RangeAsync(today, today.AddDays(1), ct);
        var periods = await calendar.SchoolPeriodsAsync(ct);
        var allTasks = await tasks.ListAsync(ct);
        var board = await fees.BoardAsync(ct);
        var goalList = await goals.ListAsync(ct);
        var tripList = await trips.ListAsync(ct);

        var todays = view.Events.Where(e => e.Covers(today)).ToList();
        var allDay = todays.Where(e => e.AllDay).OrderBy(e => e.Calendar).ToList();
        var timed = todays.Where(e => !e.AllDay).OrderBy(e => e.Start).ToList();

        var due = allTasks.Where(t => TaskRules.IsDueTodayOrOverdue(t, nowUtc)).ToList();
        var deadlines = allTasks.Where(t => t.IsImportant && !t.IsDone && t.DueDate >= today)
            .OrderBy(t => t.DueAtUtc).Take(3).ToList();

        var feesThisWeek = board.Fees
            .Select(f => new FeeDue(f, FeeSchedule.State(f, today)))
            .Where(f => f.State is FeeState.AwaitingConfirmation or FeeState.Overdue ||
                        (f.State == FeeState.DueSoon && f.Fee.CurrentDue <= today.AddDays(7)))
            .OrderBy(f => f.Fee.CurrentDue).ToList();

        var step = goalList.Where(g => g.NextMilestone is not null)
            .Select(g => new GoalStep(g, g.NextMilestone!))
            .OrderBy(s => s.Milestone.TargetDate ?? DateOnly.MaxValue).FirstOrDefault();

        var nextTrip = TripRules.Group(tripList, today).Upcoming.FirstOrDefault();
        var openItems = 0;
        if (nextTrip is not null)
        {
            var tripTasks = await tasks.ForTripAsync(nextTrip.Id, ct);
            openItems = tripTasks.Count(t => !t.IsDone);
        }

        return new HomeModel(now, today, SchoolLine(periods, today), family, allDay, timed, due, deadlines, feesThisWeek,
            step, nextTrip, openItems, view.Reachable, view.StaleSinceUtc);
    }

    public static string? SchoolLine(IReadOnlyList<SchoolPeriod> periods, DateOnly today)
    {
        var holiday = SchoolCalendar.HolidayOn(periods, today);
        if (holiday is null) return null;
        var next = SchoolCalendar.NextTermAfter(periods, today);
        return next is null ? holiday.Name : $"{holiday.Name}. School reopens {SgTime.ShortDate(next.Start)}.";
    }
}
