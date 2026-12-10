namespace FamilyDashboard.Core.Fees;

public enum FeeState { Upcoming, DueSoon, Overdue, AwaitingConfirmation, Paid, Closed }

public sealed record FeeOccurrence(Fee Fee, DateOnly Due, bool Paid);

public sealed record FeeTotals(decimal Month, decimal MonthPaid, decimal Next30Days);

public static class FeeSchedule
{
    /// <summary>The first due date of a new fee, on or after <paramref name="from"/>.</summary>
    public static DateOnly? FirstDue(Fee fee, DateOnly from, IReadOnlyList<DateOnly> termStarts) => fee.Frequency switch
    {
        FeeFrequency.Monthly => MonthlyOnOrAfter(fee.DueDay ?? 1, from),
        FeeFrequency.Yearly when fee.DueDate is { } d => YearlyOnOrAfter(d, from),
        FeeFrequency.Termly => termStarts.Where(t => t >= from).Order().Cast<DateOnly?>().FirstOrDefault(),
        FeeFrequency.OneOff => fee.DueDate,
        _ => null,
    };

    /// <summary>The due date after <paramref name="due"/>. Null when there is none (one-off, or no more known terms).</summary>
    public static DateOnly? NextAfter(Fee fee, DateOnly due, IReadOnlyList<DateOnly> termStarts) => fee.Frequency switch
    {
        FeeFrequency.Monthly => MonthlyOnOrAfter(fee.DueDay ?? due.Day, FirstOfNextMonth(due)),
        FeeFrequency.Yearly => YearlyOnOrAfter(fee.DueDate ?? due, due.AddDays(1)),
        FeeFrequency.Termly => termStarts.Where(t => t > due).Order().Cast<DateOnly?>().FirstOrDefault(),
        _ => null,
    };

    /// <summary>"Mark paid" closes the current cycle and opens the next one.</summary>
    public static FeePayment MarkPaid(Fee fee, DateOnly today, int memberId, IReadOnlyList<DateOnly> termStarts)
    {
        if (fee.CurrentDue is not { } due) throw new InvalidOperationException("This fee has no open cycle.");
        var payment = new FeePayment { FeeId = fee.Id, CycleDue = due, Amount = fee.Amount, PaidOn = today, ConfirmedById = memberId };
        fee.LastPaidDate = today;
        fee.CurrentDue = NextAfter(fee, due, termStarts);
        fee.AskAgainOn = null;
        return payment;
    }

    /// <summary>Undo the last "Mark paid": reopen the cycle it closed.</summary>
    public static void UndoPaid(Fee fee, FeePayment payment, DateOnly? previousLastPaid)
    {
        fee.CurrentDue = payment.CycleDue;
        fee.LastPaidDate = previousLastPaid;
    }

    public static FeeState State(Fee fee, DateOnly today)
    {
        if (fee.CurrentDue is not { } due) return FeeState.Closed;
        if (fee.IsAutoDebit)
        {
            if (due > today) return due.DayNumber - today.DayNumber <= 7 ? FeeState.DueSoon : FeeState.Upcoming;
            return fee.AskAgainOn is { } again && again > today ? FeeState.Upcoming : FeeState.AwaitingConfirmation;
        }
        if (due < today) return FeeState.Overdue;
        return due.DayNumber - today.DayNumber <= 7 ? FeeState.DueSoon : FeeState.Upcoming;
    }

    /// <summary>Unpaid due dates from the open cycle up to and including <paramref name="to"/>.</summary>
    public static IEnumerable<DateOnly> OpenDueDates(Fee fee, DateOnly to, IReadOnlyList<DateOnly> termStarts)
    {
        var d = fee.CurrentDue;
        var guard = 0;
        while (d is { } due && due <= to && guard++ < 500)
        {
            yield return due;
            d = NextAfter(fee, due, termStarts);
        }
    }

    /// <summary>
    /// Month: every cycle due in the calendar month, paid or not. Next 30 days: unpaid cycles due before
    /// today + 30, including an open cycle that is already late, since that money still has to go out.
    /// </summary>
    public static FeeTotals Totals(IEnumerable<Fee> fees, IEnumerable<FeePayment> payments, DateOnly today, IReadOnlyList<DateOnly> termStarts)
    {
        var monthStart = new DateOnly(today.Year, today.Month, 1);
        var monthEnd = monthStart.AddMonths(1).AddDays(-1);
        var windowEnd = today.AddDays(29);
        decimal month = 0, paid = 0, next30 = 0;
        var active = fees.Where(f => !f.IsArchived).ToList();
        foreach (var p in payments.Where(p => p.CycleDue >= monthStart && p.CycleDue <= monthEnd))
        {
            month += p.Amount;
            paid += p.Amount;
        }
        foreach (var f in active)
        {
            var last = monthEnd > windowEnd ? monthEnd : windowEnd;
            foreach (var due in OpenDueDates(f, last, termStarts))
            {
                if (due >= monthStart && due <= monthEnd) month += f.Amount;
                if (due <= windowEnd) next30 += f.Amount;
            }
        }
        return new FeeTotals(month, paid, next30);
    }

    public static DateOnly MonthlyOnOrAfter(int day, DateOnly from)
    {
        var candidate = Clamp(from.Year, from.Month, day);
        return candidate >= from ? candidate : Clamp(FirstOfNextMonth(from).Year, FirstOfNextMonth(from).Month, day);
    }

    private static DateOnly YearlyOnOrAfter(DateOnly anchor, DateOnly from)
    {
        var candidate = Clamp(from.Year, anchor.Month, anchor.Day);
        return candidate >= from ? candidate : Clamp(from.Year + 1, anchor.Month, anchor.Day);
    }

    private static DateOnly FirstOfNextMonth(DateOnly d) => new DateOnly(d.Year, d.Month, 1).AddMonths(1);

    private static DateOnly Clamp(int year, int month, int day) =>
        new(year, month, Math.Min(Math.Max(day, 1), DateTime.DaysInMonth(year, month)));

    public static string Money(decimal amount) => "S$ " + amount.ToString("#,##0.00", System.Globalization.CultureInfo.InvariantCulture);
}
