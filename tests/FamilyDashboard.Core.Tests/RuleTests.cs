using FamilyDashboard.Core.Calendar;
using FamilyDashboard.Core.Goals;
using FamilyDashboard.Core.Grocery;
using FamilyDashboard.Core.Safety;
using FamilyDashboard.Core.School;
using FamilyDashboard.Core.Tasks;
using FamilyDashboard.Core.Time;

namespace FamilyDashboard.Core.Tests;

public class TaskRuleTests
{
    private static DateTime Utc(int y, int m, int d, int h = 0, int min = 0) => SgTime.ToUtc(new DateTime(y, m, d, h, min, 0));
    private static readonly DateTime Now = Utc(2026, 12, 10, 11, 40);

    [Fact]
    public void Overdue_first_then_by_due_then_undated_then_done()
    {
        var undated = new TaskItem { Id = 1, Title = "undated" };
        var later = new TaskItem { Id = 2, Title = "later", DueAtUtc = Utc(2026, 12, 16, 9) };
        var overdue = new TaskItem { Id = 3, Title = "overdue", DueAtUtc = Utc(2026, 12, 9, 9) };
        var today = new TaskItem { Id = 4, Title = "today", DueAtUtc = Utc(2026, 12, 10, 17) };
        var done = new TaskItem { Id = 5, Title = "done", DueAtUtc = Utc(2026, 12, 1), DoneAtUtc = Now };

        var order = TaskRules.Order([undated, later, overdue, today, done], Now).Select(t => t.Title);

        Assert.Equal(["overdue", "today", "later", "undated", "done"], order);
    }

    [Fact]
    public void All_day_task_due_today_is_not_overdue_until_tomorrow()
    {
        var t = new TaskItem { DueAtUtc = Utc(2026, 12, 10), DueAllDay = true };
        Assert.False(t.IsOverdue(Utc(2026, 12, 10, 23, 59)));
        Assert.True(t.IsOverdue(Utc(2026, 12, 11, 0, 1)));
    }

    [Fact]
    public void Repeating_task_moves_from_its_due_date_not_the_done_date()
    {
        var t = new TaskItem { Title = "Water plants", DueAtUtc = Utc(2026, 12, 5, 9), ReminderAtUtc = Utc(2026, 12, 5, 8), Repeat = RepeatRule.Weekly };
        var next = TaskRules.NextOccurrence(t, Now)!;
        Assert.Equal(Utc(2026, 12, 12, 9), next.DueAtUtc);
        Assert.Equal(Utc(2026, 12, 12, 8), next.ReminderAtUtc);
    }

    [Fact]
    public void Weekday_repeat_skips_the_weekend()
    {
        var friday = new TaskItem { DueAtUtc = Utc(2026, 12, 11, 7), Repeat = RepeatRule.Weekdays };
        Assert.Equal(Utc(2026, 12, 14, 7), TaskRules.NextDue(friday));
    }

    [Fact]
    public void Countdown_reads_in_whole_days()
    {
        var today = new DateOnly(2026, 12, 10);
        Assert.Equal("Today", SgTime.Countdown(today, today));
        Assert.Equal("Tomorrow", SgTime.Countdown(today, today.AddDays(1)));
        Assert.Equal("6 days", SgTime.Countdown(today, new DateOnly(2026, 12, 16)));
    }
}

public class GroceryTests
{
    [Theory]
    [InlineData("2 x milk", "Milk", "2")]
    [InlineData("eggs 1 tray", "Eggs", "1 tray")]
    [InlineData("bananas", "Bananas", "")]
    [InlineData("1.5kg chicken thighs", "Chicken thighs", "1.5kg")]
    [InlineData("kitchen towels x6", "Kitchen towels", "6")]
    public void Parses_quantity_and_name(string input, string name, string qty)
    {
        var (n, q) = GroceryCategories.Parse(input);
        Assert.Equal(name, n);
        Assert.Equal(qty, q);
    }

    [Theory]
    [InlineData("Fresh milk", GroceryCategories.Dairy)]
    [InlineData("Kai lan", GroceryCategories.Produce)]
    [InlineData("Dishwashing liquid", GroceryCategories.Household)]
    [InlineData("Jasmine rice", GroceryCategories.Pantry)]
    public void Guesses_category(string name, string category) => Assert.Equal(category, GroceryCategories.Guess(name));
}

public class GoalTests
{
    [Fact]
    public void Progress_is_done_over_total_and_next_is_earliest_undone()
    {
        var g = new Goal
        {
            Milestones =
            [
                new() { Title = "Stage 1", IsDone = true, TargetDate = new(2026, 7, 1) },
                new() { Title = "Stage 4", TargetDate = new(2027, 2, 1) },
                new() { Title = "Stage 3", TargetDate = new(2026, 12, 19) },
                new() { Title = "Stage 2", IsDone = true, TargetDate = new(2026, 10, 1) },
            ],
        };
        Assert.Equal(0.5, g.Progress);
        Assert.Equal("Stage 3", g.NextMilestone!.Title);
        Assert.Null(new Goal().Progress);
    }

    [Fact]
    public void Quarterly_review_is_the_next_quarter_start()
    {
        Assert.Equal(new DateOnly(2027, 1, 1), GoalReview.NextReview(new DateOnly(2026, 12, 10)));
        Assert.Equal(new DateOnly(2027, 4, 1), GoalReview.NextReview(new DateOnly(2027, 1, 1)));
    }
}

public class SchoolTests
{
    private static readonly IReadOnlyList<SchoolPeriod> Periods = SchoolCalendar.Moe2027();

    [Fact]
    public void Trip_inside_june_holidays_misses_no_school()
    {
        Assert.Equal(0, SchoolCalendar.CountSchoolDays(Periods, new(2027, 6, 7), new(2027, 6, 13)));
    }

    [Fact]
    public void Trip_running_into_term_three_counts_weekdays_only()
    {
        // Mon 28 Jun to Sun 4 Jul 2027: five school days.
        Assert.Equal(5, SchoolCalendar.CountSchoolDays(Periods, new(2027, 6, 21), new(2027, 7, 4)));
    }

    [Fact]
    public void Public_holidays_are_not_school_days()
    {
        var holidays = new HashSet<DateOnly> { new(2027, 3, 26) };
        Assert.False(SchoolCalendar.IsSchoolDay(Periods, new(2027, 3, 26), holidays));
        Assert.True(SchoolCalendar.IsSchoolDay(Periods, new(2027, 3, 25), holidays));
    }
}

public class SafetyTests
{
    [Theory]
    [InlineData("Card 4111 1111 1111 1111", true)]
    [InlineData("acct 123-456789-0", true)]
    [InlineData("Ref ABC123, seat 14A", false)]
    [InlineData("Call 9123 4567", false)]
    [InlineData("Due 2026-12-10", false)]
    [InlineData(null, false)]
    public void Spots_account_and_card_numbers(string? text, bool sensitive) =>
        Assert.Equal(sensitive, SensitiveNumberGuard.LooksSensitive(text));
}

public class EventTagTests
{
    [Fact]
    public void Tags_round_trip_and_ignore_junk()
    {
        Assert.Equal("1,3", EventTags.Format([3, 1]));
        Assert.Equal([3, 1], EventTags.Parse("3, 1, x, 3"));
        Assert.Empty(EventTags.Parse(null));
    }
}
