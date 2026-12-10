using FamilyDashboard.Core.Goals;
using FamilyDashboard.Core.Safety;
using FamilyDashboard.Infrastructure.Data;
using FamilyDashboard.Infrastructure.Live;
using Microsoft.EntityFrameworkCore;

namespace FamilyDashboard.Infrastructure.Services;

public sealed class GoalService(IDbContextFactory<AppDbContext> dbf, ChangeNotifier notifier, TimeProvider clock)
{
    public async Task<List<Goal>> ListAsync(CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var goals = await db.Goals.AsNoTracking().Include(g => g.Milestones).ToListAsync(ct);
        foreach (var g in goals) g.Milestones = g.Milestones.OrderBy(m => m.SortOrder).ThenBy(m => m.TargetDate).ToList();
        return goals.OrderBy(g => g.Progress == 1).ThenBy(g => g.NextMilestone?.TargetDate ?? DateOnly.MaxValue).ToList();
    }

    public async Task<Goal> SaveAsync(Goal edited, int byMemberId, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(edited.Title)) throw new InvalidOperationException("Give the goal a title.");
        SensitiveNumberGuard.Ensure(edited.Why, "Why");
        await using var db = await dbf.CreateDbContextAsync(ct);
        Goal goal;
        if (edited.Id == 0)
        {
            goal = new Goal();
            db.Goals.Add(goal);
        }
        else
        {
            goal = await db.Goals.Include(g => g.Milestones).FirstOrDefaultAsync(g => g.Id == edited.Id, ct)
                   ?? throw new InvalidOperationException("That goal was deleted.");
        }
        goal.Title = edited.Title.Trim();
        goal.OwnerMemberId = edited.OwnerMemberId;
        goal.Category = edited.Category;
        goal.TargetDate = edited.TargetDate;
        goal.Why = edited.Why?.Trim() ?? "";
        goal.ReviewDate = edited.ReviewDate;

        var keep = edited.Milestones.Where(m => !string.IsNullOrWhiteSpace(m.Title)).ToList();
        goal.Milestones.RemoveAll(m => keep.All(k => k.Id != m.Id));
        var order = 0;
        foreach (var k in keep)
        {
            var m = k.Id == 0 ? null : goal.Milestones.FirstOrDefault(x => x.Id == k.Id);
            if (m is null) { m = new Milestone(); goal.Milestones.Add(m); }
            m.Title = k.Title.Trim();
            m.TargetDate = k.TargetDate;
            m.SortOrder = order++;
            if (m.IsDone != k.IsDone) { m.IsDone = k.IsDone; m.DoneAtUtc = k.IsDone ? clock.GetUtcNow().UtcDateTime : null; }
        }
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Goals, byMemberId);
        return goal;
    }

    public async Task ToggleMilestoneAsync(int milestoneId, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var m = await db.Milestones.FindAsync([milestoneId], ct);
        if (m is null) return;
        m.IsDone = !m.IsDone;
        m.DoneAtUtc = m.IsDone ? clock.GetUtcNow().UtcDateTime : null;
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Goals, byMemberId, m.Title);
    }

    public async Task DeleteAsync(int goalId, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var g = await db.Goals.FindAsync([goalId], ct);
        if (g is null) return;
        db.Goals.Remove(g);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Goals, byMemberId);
    }
}
