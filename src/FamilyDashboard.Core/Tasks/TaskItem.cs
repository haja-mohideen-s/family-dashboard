using FamilyDashboard.Core.Time;

namespace FamilyDashboard.Core.Tasks;

public enum RepeatRule { None, Daily, Weekdays, Weekly, Monthly, Yearly }

public class TaskItem
{
    public int Id { get; set; }
    public string Title { get; set; } = "";
    /// <summary>One adult.</summary>
    public int AssigneeId { get; set; }
    public int? ChildTagId { get; set; }
    /// <summary>Due date and time in UTC. Null = no due date.</summary>
    public DateTime? DueAtUtc { get; set; }
    /// <summary>When true the task is due on a date, not at a time.</summary>
    public bool DueAllDay { get; set; }
    public DateTime? ReminderAtUtc { get; set; }
    public RepeatRule Repeat { get; set; }
    /// <summary>An important task is a deadline: countdown on Home, all-day event on the Family calendar.</summary>
    public bool IsImportant { get; set; }
    public string? Notes { get; set; }
    public int? DoneById { get; set; }
    public DateTime? DoneAtUtc { get; set; }
    public int? TripId { get; set; }
    /// <summary>The all-day event on the Family calendar for an important task.</summary>
    public string? FamilyEventId { get; set; }
    public DateTime CreatedAtUtc { get; set; }

    public bool IsDone => DoneAtUtc is not null;

    public DateOnly? DueDate => DueAtUtc is { } d ? DateOnly.FromDateTime(SgTime.ToLocal(d)) : null;

    public bool IsOverdue(DateTime nowUtc) =>
        !IsDone && DueAtUtc is { } due &&
        (DueAllDay ? DueDate!.Value < DateOnly.FromDateTime(SgTime.ToLocal(nowUtc)) : due < nowUtc);
}

public static class TaskRules
{
    /// <summary>Overdue first (oldest first), then by due time, undated last. Done tasks go last by done time.</summary>
    public static IEnumerable<TaskItem> Order(IEnumerable<TaskItem> tasks, DateTime nowUtc) =>
        tasks.OrderBy(t => t.IsDone)
             .ThenBy(t => t.IsOverdue(nowUtc) ? 0 : 1)
             .ThenBy(t => t.DueAtUtc is null ? 1 : 0)
             .ThenBy(t => t.DueAtUtc)
             .ThenByDescending(t => t.DoneAtUtc)
             .ThenBy(t => t.Id);

    public static bool IsDueTodayOrOverdue(TaskItem t, DateTime nowUtc)
    {
        if (t.IsDone || t.DueAtUtc is null) return false;
        var today = DateOnly.FromDateTime(SgTime.ToLocal(nowUtc));
        return t.IsOverdue(nowUtc) || t.DueDate == today;
    }

    /// <summary>The next due date of a repeating task, counted from its due date, not the day it was done.</summary>
    public static DateTime? NextDue(TaskItem t)
    {
        if (t.Repeat == RepeatRule.None || t.DueAtUtc is null) return null;
        var local = SgTime.ToLocal(t.DueAtUtc.Value);
        var next = t.Repeat switch
        {
            RepeatRule.Daily => local.AddDays(1),
            RepeatRule.Weekdays => local.DayOfWeek switch
            {
                DayOfWeek.Friday => local.AddDays(3),
                DayOfWeek.Saturday => local.AddDays(2),
                _ => local.AddDays(1),
            },
            RepeatRule.Weekly => local.AddDays(7),
            RepeatRule.Monthly => local.AddMonths(1),
            RepeatRule.Yearly => local.AddYears(1),
            _ => local,
        };
        return SgTime.ToUtc(next);
    }

    /// <summary>The copy made when a repeating task is done.</summary>
    public static TaskItem? NextOccurrence(TaskItem t, DateTime nowUtc)
    {
        var next = NextDue(t);
        if (next is null) return null;
        var shift = next.Value - t.DueAtUtc!.Value;
        return new TaskItem
        {
            Title = t.Title, AssigneeId = t.AssigneeId, ChildTagId = t.ChildTagId,
            DueAtUtc = next, DueAllDay = t.DueAllDay, ReminderAtUtc = t.ReminderAtUtc + shift,
            Repeat = t.Repeat, IsImportant = t.IsImportant, Notes = t.Notes, TripId = t.TripId,
            CreatedAtUtc = nowUtc,
        };
    }

    public static string DescribeRepeat(RepeatRule r) => r switch
    {
        RepeatRule.Daily => "Every day",
        RepeatRule.Weekdays => "Weekdays",
        RepeatRule.Weekly => "Weekly",
        RepeatRule.Monthly => "Monthly",
        RepeatRule.Yearly => "Yearly",
        _ => "",
    };
}
