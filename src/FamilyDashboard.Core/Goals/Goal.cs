namespace FamilyDashboard.Core.Goals;

public enum GoalCategory { Family, Education, Home, Health, Finance }

public class Goal
{
    public int Id { get; set; }
    public string Title { get; set; } = "";
    /// <summary>Null = the whole family; otherwise a member.</summary>
    public int? OwnerMemberId { get; set; }
    public GoalCategory Category { get; set; }
    public DateOnly? TargetDate { get; set; }
    public string Why { get; set; } = "";
    public DateOnly? ReviewDate { get; set; }
    public List<Milestone> Milestones { get; set; } = [];

    /// <summary>Milestones done ÷ milestones total. Null when there are none.</summary>
    public double? Progress => Milestones.Count == 0 ? null : (double)Milestones.Count(m => m.IsDone) / Milestones.Count;

    /// <summary>The earliest milestone not yet done.</summary>
    public Milestone? NextMilestone => Milestones.Where(m => !m.IsDone)
        .OrderBy(m => m.TargetDate ?? DateOnly.MaxValue).ThenBy(m => m.SortOrder).FirstOrDefault();
}

public class Milestone
{
    public int Id { get; set; }
    public int GoalId { get; set; }
    public string Title { get; set; } = "";
    public DateOnly? TargetDate { get; set; }
    public bool IsDone { get; set; }
    public DateTime? DoneAtUtc { get; set; }
    public int SortOrder { get; set; }
}

public static class GoalReview
{
    /// <summary>Quarterly review dates: 1 Jan, 1 Apr, 1 Jul, 1 Oct. Returns the first one after <paramref name="today"/>.</summary>
    public static DateOnly NextReview(DateOnly today)
    {
        foreach (var month in new[] { 1, 4, 7, 10 })
        {
            var d = new DateOnly(today.Year, month, 1);
            if (d > today) return d;
        }
        return new DateOnly(today.Year + 1, 1, 1);
    }
}
