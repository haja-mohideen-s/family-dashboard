namespace FamilyDashboard.Core.School;

public class SchoolPeriod
{
    public int Id { get; set; }
    public int Year { get; set; }
    public string Name { get; set; } = "";
    public DateOnly Start { get; set; }
    public DateOnly End { get; set; }
    public bool IsHoliday { get; set; }
    /// <summary>The event on the School calendar, once imported.</summary>
    public string? SchoolEventId { get; set; }
}

public static class SchoolCalendar
{
    /// <summary>MOE primary school terms and holidays for 2027.</summary>
    public static IReadOnlyList<SchoolPeriod> Moe2027() =>
    [
        P("Term I", 2027, 1, 4, 3, 12, false),
        P("March holidays", 2027, 3, 13, 3, 21, true),
        P("Term II", 2027, 3, 22, 5, 28, false),
        P("June holidays", 2027, 5, 29, 6, 27, true),
        P("Term III", 2027, 6, 28, 9, 3, false),
        P("September holidays", 2027, 9, 4, 9, 12, true),
        P("Term IV", 2027, 9, 13, 11, 19, false),
        P("Year-end holidays", 2027, 11, 20, 12, 31, true),
    ];

    /// <summary>MOE 2026 dates, so the app knows December 2026 is a holiday before the 2027 import.</summary>
    public static IReadOnlyList<SchoolPeriod> Moe2026YearEnd() =>
    [
        P("Year-end holidays", 2026, 11, 21, 12, 31, true),
    ];

    private static SchoolPeriod P(string name, int year, int m1, int d1, int m2, int d2, bool holiday) =>
        new() { Name = name, Year = year, Start = new DateOnly(year, m1, d1), End = new DateOnly(year, m2, d2), IsHoliday = holiday };

    public static bool IsHoliday(IEnumerable<SchoolPeriod> periods, DateOnly date) =>
        periods.Any(p => p.IsHoliday && date >= p.Start && date <= p.End);

    /// <summary>A school day is a weekday inside a term that is not a public holiday.</summary>
    public static bool IsSchoolDay(IReadOnlyList<SchoolPeriod> periods, DateOnly date, ISet<DateOnly>? publicHolidays = null)
    {
        if (date.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday) return false;
        if (publicHolidays?.Contains(date) == true) return false;
        return periods.Any(p => !p.IsHoliday && date >= p.Start && date <= p.End);
    }

    public static int CountSchoolDays(IReadOnlyList<SchoolPeriod> periods, DateOnly start, DateOnly end, ISet<DateOnly>? publicHolidays = null)
    {
        var count = 0;
        for (var d = start; d <= end; d = d.AddDays(1))
            if (IsSchoolDay(periods, d, publicHolidays)) count++;
        return count;
    }

    public static IReadOnlyList<DateOnly> TermStarts(IEnumerable<SchoolPeriod> periods) =>
        periods.Where(p => !p.IsHoliday).Select(p => p.Start).Order().ToList();

    /// <summary>The holiday period covering a date, if any, e.g. "School reopens Mon 4 Jan".</summary>
    public static SchoolPeriod? HolidayOn(IEnumerable<SchoolPeriod> periods, DateOnly date) =>
        periods.FirstOrDefault(p => p.IsHoliday && date >= p.Start && date <= p.End);

    public static SchoolPeriod? NextTermAfter(IEnumerable<SchoolPeriod> periods, DateOnly date) =>
        periods.Where(p => !p.IsHoliday && p.Start > date).OrderBy(p => p.Start).FirstOrDefault();
}
