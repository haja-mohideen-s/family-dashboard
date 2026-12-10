using FamilyDashboard.Core.Fees;
using FamilyDashboard.Core.School;

namespace FamilyDashboard.Core.Tests;

public class FeeScheduleTests
{
    private static readonly IReadOnlyList<DateOnly> Terms = SchoolCalendar.TermStarts(SchoolCalendar.Moe2027());
    private static DateOnly D(int y, int m, int d) => new(y, m, d);

    [Fact]
    public void Monthly_fee_on_the_31st_falls_on_the_last_day_of_short_months()
    {
        var fee = new Fee { Frequency = FeeFrequency.Monthly, DueDay = 31 };
        Assert.Equal(D(2027, 2, 28), FeeSchedule.NextAfter(fee, D(2027, 1, 31), Terms));
        Assert.Equal(D(2027, 3, 31), FeeSchedule.NextAfter(fee, D(2027, 2, 28), Terms));
        Assert.Equal(D(2027, 4, 30), FeeSchedule.NextAfter(fee, D(2027, 3, 31), Terms));
    }

    [Fact]
    public void First_due_of_a_monthly_fee_is_this_month_or_next()
    {
        var fee = new Fee { Frequency = FeeFrequency.Monthly, DueDay = 14 };
        Assert.Equal(D(2026, 12, 14), FeeSchedule.FirstDue(fee, D(2026, 12, 10), Terms));
        Assert.Equal(D(2027, 1, 14), FeeSchedule.FirstDue(fee, D(2026, 12, 15), Terms));
    }

    [Fact]
    public void Yearly_fee_on_29_February_moves_to_28_February_in_common_years()
    {
        var fee = new Fee { Frequency = FeeFrequency.Yearly, DueDate = D(2028, 2, 29) };
        Assert.Equal(D(2027, 2, 28), FeeSchedule.FirstDue(fee, D(2026, 12, 10), Terms));
        Assert.Equal(D(2028, 2, 29), FeeSchedule.NextAfter(fee, D(2027, 2, 28), Terms));
    }

    [Fact]
    public void Termly_fee_follows_term_start_dates()
    {
        var fee = new Fee { Frequency = FeeFrequency.Termly };
        Assert.Equal(D(2027, 1, 4), FeeSchedule.FirstDue(fee, D(2026, 12, 10), Terms));
        Assert.Equal(D(2027, 3, 22), FeeSchedule.NextAfter(fee, D(2027, 1, 4), Terms));
        Assert.Null(FeeSchedule.NextAfter(fee, D(2027, 9, 13), Terms));
    }

    [Fact]
    public void Mark_paid_closes_only_the_current_cycle()
    {
        var fee = new Fee { Id = 1, Frequency = FeeFrequency.Monthly, DueDay = 14, Amount = 240, CurrentDue = D(2026, 12, 14) };
        var payment = FeeSchedule.MarkPaid(fee, D(2026, 12, 10), 1, Terms);
        Assert.Equal(D(2026, 12, 14), payment.CycleDue);
        Assert.Equal(D(2027, 1, 14), fee.CurrentDue);
        Assert.Equal(D(2026, 12, 10), fee.LastPaidDate);

        FeeSchedule.UndoPaid(fee, payment, null);
        Assert.Equal(D(2026, 12, 14), fee.CurrentDue);
        Assert.Null(fee.LastPaidDate);
    }

    [Fact]
    public void One_off_fee_closes_for_good_when_paid()
    {
        var fee = new Fee { Frequency = FeeFrequency.OneOff, DueDate = D(2026, 12, 18), CurrentDue = D(2026, 12, 18), Amount = 25 };
        FeeSchedule.MarkPaid(fee, D(2026, 12, 10), 1, Terms);
        Assert.True(fee.IsClosed);
        Assert.Equal(FeeState.Closed, FeeSchedule.State(fee, D(2026, 12, 10)));
    }

    [Fact]
    public void Auto_debit_asks_on_the_day_and_not_again_after_not_yet()
    {
        var today = D(2026, 12, 10);
        var fee = new Fee { Frequency = FeeFrequency.Monthly, DueDay = 9, IsAutoDebit = true, CurrentDue = D(2026, 12, 9) };
        Assert.Equal(FeeState.AwaitingConfirmation, FeeSchedule.State(fee, today));
        fee.AskAgainOn = today.AddDays(1);
        Assert.Equal(FeeState.Upcoming, FeeSchedule.State(fee, today));
        Assert.Equal(FeeState.AwaitingConfirmation, FeeSchedule.State(fee, today.AddDays(1)));
    }

    [Fact]
    public void Totals_count_the_month_and_the_next_30_days()
    {
        var today = D(2026, 12, 10);
        var tuition = new Fee { Id = 1, Frequency = FeeFrequency.Monthly, DueDay = 1, Amount = 320, CurrentDue = D(2027, 1, 1) };
        var piano = new Fee { Id = 2, Frequency = FeeFrequency.Monthly, DueDay = 14, Amount = 240, CurrentDue = D(2026, 12, 14) };
        var insurance = new Fee { Id = 3, Frequency = FeeFrequency.Yearly, DueDate = D(2027, 1, 23), Amount = 1180, CurrentDue = D(2027, 1, 23) };
        var paid = new[] { new FeePayment { FeeId = 1, CycleDue = D(2026, 12, 1), Amount = 320, PaidOn = D(2026, 12, 1) } };

        var totals = FeeSchedule.Totals([tuition, piano, insurance], paid, today, Terms);

        Assert.Equal(560m, totals.Month);       // tuition (paid) + piano
        Assert.Equal(320m, totals.MonthPaid);
        Assert.Equal(560m, totals.Next30Days);  // piano 14 Dec + tuition 1 Jan; insurance 23 Jan is outside
    }

    [Fact]
    public void Late_open_cycle_still_counts_in_next_30_days()
    {
        var giro = new Fee { Frequency = FeeFrequency.Monthly, DueDay = 9, Amount = 13, IsAutoDebit = true, CurrentDue = D(2026, 12, 9) };
        var totals = FeeSchedule.Totals([giro], [], D(2026, 12, 10), Terms);
        Assert.Equal(13m, totals.Next30Days); // 9 Dec, awaiting confirmation; 9 Jan is day 31
    }
}
