using FamilyDashboard.Core;
using FamilyDashboard.Core.Members;
using FamilyDashboard.Core.Safety;
using FamilyDashboard.Core.Tasks;
using FamilyDashboard.Core.Time;
using FamilyDashboard.Infrastructure.Calendar;
using FamilyDashboard.Infrastructure.Data;
using FamilyDashboard.Infrastructure.Live;
using Microsoft.EntityFrameworkCore;

namespace FamilyDashboard.Infrastructure.Services;

public sealed class TaskService(IDbContextFactory<AppDbContext> dbf, CalendarWriter calendar, ChangeNotifier notifier, TimeProvider clock)
{
    /// <summary>Open tasks, plus tasks done in the last 14 days.</summary>
    public async Task<List<TaskItem>> ListAsync(CancellationToken ct = default)
    {
        var since = clock.GetUtcNow().UtcDateTime.AddDays(-14);
        await using var db = await dbf.CreateDbContextAsync(ct);
        var list = await db.Tasks.AsNoTracking().Where(t => t.DoneAtUtc == null || t.DoneAtUtc > since).ToListAsync(ct);
        return TaskRules.Order(list, clock.GetUtcNow().UtcDateTime).ToList();
    }

    public async Task<List<TaskItem>> ForTripAsync(int tripId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var list = await db.Tasks.AsNoTracking().Where(t => t.TripId == tripId).ToListAsync(ct);
        return TaskRules.Order(list, clock.GetUtcNow().UtcDateTime).ToList();
    }

    public async Task<TaskItem> SaveAsync(TaskItem edited, int byMemberId, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(edited.Title)) throw new InvalidOperationException("Give the task a title.");
        SensitiveNumberGuard.Ensure(edited.Notes, "Notes");
        SensitiveNumberGuard.Ensure(edited.Title, "Title");
        await using var db = await dbf.CreateDbContextAsync(ct);
        var assignee = await db.Members.FindAsync([edited.AssigneeId], ct);
        if (assignee is not { IsAdult: true }) throw new InvalidOperationException("Assign the task to one of the adults.");

        TaskItem task;
        if (edited.Id == 0)
        {
            task = new TaskItem { CreatedAtUtc = clock.GetUtcNow().UtcDateTime };
            db.Tasks.Add(task);
        }
        else
        {
            task = await db.Tasks.FindAsync([edited.Id], ct) ?? throw new InvalidOperationException("That task was deleted.");
        }
        task.Title = edited.Title.Trim();
        task.AssigneeId = edited.AssigneeId;
        task.ChildTagId = edited.ChildTagId;
        task.DueAtUtc = edited.DueAtUtc;
        task.DueAllDay = edited.DueAllDay;
        task.ReminderAtUtc = edited.ReminderAtUtc;
        task.Repeat = edited.Repeat;
        task.IsImportant = edited.IsImportant;
        task.Notes = string.IsNullOrWhiteSpace(edited.Notes) ? null : edited.Notes.Trim();
        task.TripId = edited.TripId;
        await db.SaveChangesAsync(ct);

        await ScheduleReminderAsync(db, task, assignee, ct);
        await calendar.SyncTaskAsync(task, ct);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Tasks, byMemberId, task.Title);
        return task;
    }

    /// <summary>Marks a task done (or not done). Done on a repeating task creates the next one.</summary>
    public async Task<ToggleResult> ToggleDoneAsync(int id, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var task = await db.Tasks.FindAsync([id], ct) ?? throw new InvalidOperationException("That task was deleted.");
        int? nextId = null;
        if (task.IsDone)
        {
            task.DoneAtUtc = null;
            task.DoneById = null;
        }
        else
        {
            var now = clock.GetUtcNow().UtcDateTime;
            task.DoneAtUtc = now;
            task.DoneById = byMemberId;
            db.Reminders.RemoveRange(db.Reminders.Where(r => r.TaskId == task.Id && r.SentAtUtc == null));
            if (TaskRules.NextOccurrence(task, now) is { } next)
            {
                db.Tasks.Add(next);
                await db.SaveChangesAsync(ct);
                nextId = next.Id;
                var assignee = await db.Members.FindAsync([next.AssigneeId], ct);
                if (assignee is not null) await ScheduleReminderAsync(db, next, assignee, ct);
                await calendar.SyncTaskAsync(next, ct);
            }
        }
        await db.SaveChangesAsync(ct);
        await calendar.SyncTaskAsync(task, ct);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Tasks, byMemberId, task.Title);
        return new ToggleResult(task.IsDone, nextId);
    }

    /// <summary>Undo of "done": reopens the task and removes the repeat it created.</summary>
    public async Task UndoDoneAsync(int id, int? createdNextId, int byMemberId, CancellationToken ct = default)
    {
        if (createdNextId is { } nid) await DeleteAsync(nid, byMemberId, ct);
        await using var db = await dbf.CreateDbContextAsync(ct);
        var task = await db.Tasks.FindAsync([id], ct);
        if (task is null || !task.IsDone) return;
        task.DoneAtUtc = null;
        task.DoneById = null;
        await db.SaveChangesAsync(ct);
        var assignee = await db.Members.FindAsync([task.AssigneeId], ct);
        if (assignee is not null) await ScheduleReminderAsync(db, task, assignee, ct);
        await calendar.SyncTaskAsync(task, ct);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Tasks, byMemberId, task.Title);
    }

    public async Task DeleteAsync(int id, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var task = await db.Tasks.FindAsync([id], ct);
        if (task is null) return;
        task.IsImportant = false;
        await calendar.SyncTaskAsync(task, ct);
        db.Reminders.RemoveRange(db.Reminders.Where(r => r.TaskId == id && r.SentAtUtc == null));
        db.Tasks.Remove(task);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Tasks, byMemberId);
    }

    private async Task ScheduleReminderAsync(AppDbContext db, TaskItem task, Member assignee, CancellationToken ct)
    {
        db.Reminders.RemoveRange(db.Reminders.Where(r => r.TaskId == task.Id && r.SentAtUtc == null));
        if (task.IsDone || task.ReminderAtUtc is not { } at || at < clock.GetUtcNow().UtcDateTime.AddMinutes(-5)) return;
        var due = task.DueAtUtc is { } d
            ? task.DueAllDay ? $"due {SgTime.ShortDate(task.DueDate!.Value)}" : $"due {SgTime.ShortDate(task.DueDate!.Value)}, {SgTime.Clock(SgTime.ToLocal(d))}"
            : "no due date";
        db.Reminders.Add(new ReminderOutbox
        {
            TaskId = task.Id,
            MemberId = assignee.Id,
            DueAtUtc = at,
            Text = $"Reminder: {task.Title} ({due})",
        });
        await Task.CompletedTask;
    }
}

public sealed record ToggleResult(bool IsDone, int? CreatedNextId);
