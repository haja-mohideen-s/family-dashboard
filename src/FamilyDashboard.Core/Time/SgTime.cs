namespace FamilyDashboard.Core.Time;

/// <summary>All dates are shown in Singapore time; storage is UTC.</summary>
public static class SgTime
{
    public static readonly TimeZoneInfo Zone = FindZone();

    private static TimeZoneInfo FindZone()
    {
        foreach (var id in new[] { "Asia/Singapore", "Singapore Standard Time" })
        {
            try { return TimeZoneInfo.FindSystemTimeZoneById(id); }
            catch (TimeZoneNotFoundException) { }
        }
        return TimeZoneInfo.CreateCustomTimeZone("SGT", TimeSpan.FromHours(8), "Singapore", "Singapore");
    }

    public static DateTime Now(TimeProvider clock) => TimeZoneInfo.ConvertTimeFromUtc(clock.GetUtcNow().UtcDateTime, Zone);

    public static DateOnly Today(TimeProvider clock) => DateOnly.FromDateTime(Now(clock));

    public static DateTime ToLocal(DateTime utc) =>
        TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), Zone);

    public static DateTime ToUtc(DateTime local) =>
        TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(local, DateTimeKind.Unspecified), Zone);

    public static DateTime ToUtc(DateOnly date, TimeOnly time) => ToUtc(date.ToDateTime(time));

    /// <summary>Whole days from today to a date in Singapore time. Negative when past.</summary>
    public static int DaysUntil(DateOnly today, DateOnly date) => date.DayNumber - today.DayNumber;

    public static string Countdown(DateOnly today, DateOnly date) => DaysUntil(today, date) switch
    {
        0 => "Today",
        1 => "Tomorrow",
        < 0 and var d => d == -1 ? "Yesterday" : $"{-d} days ago",
        var d => $"{d} days",
    };

    /// <summary>"7:45 am", "2:00 pm".</summary>
    public static string Clock(DateTime local) =>
        local.ToString("h:mm tt", System.Globalization.CultureInfo.InvariantCulture).ToLowerInvariant();

    /// <summary>"Thu 10 Dec".</summary>
    public static string ShortDate(DateOnly date) =>
        date.ToString("ddd d MMM", System.Globalization.CultureInfo.InvariantCulture);
}
