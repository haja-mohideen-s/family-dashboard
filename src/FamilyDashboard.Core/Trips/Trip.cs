namespace FamilyDashboard.Core.Trips;

public enum TripStatus { Idea, Planning, Booked, Done }

public class Trip
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string Destination { get; set; } = "";
    public DateOnly? Start { get; set; }
    public DateOnly? End { get; set; }
    public TripStatus Status { get; set; }
    public decimal? Budget { get; set; }
    public string? FamilyEventId { get; set; }
    public List<TripTraveller> Travellers { get; set; } = [];
    public List<Booking> Bookings { get; set; } = [];
    public List<PackingItem> Packing { get; set; } = [];

    public int? Nights => Start is { } s && End is { } e ? e.DayNumber - s.DayNumber : null;
    public decimal BookedCost => Bookings.Sum(b => b.Cost ?? 0);
}

public class TripTraveller
{
    public int TripId { get; set; }
    public int MemberId { get; set; }
}

public class Booking
{
    public int Id { get; set; }
    public int TripId { get; set; }
    public string Type { get; set; } = "";
    public string Provider { get; set; } = "";
    /// <summary>Free text such as a reference or seat note. Card and account numbers are refused.</summary>
    public string? Note { get; set; }
    public DateOnly? Date { get; set; }
    public decimal? Cost { get; set; }
}

/// <summary>TripId null = the master packing list that each new trip copies.</summary>
public class PackingItem
{
    public int Id { get; set; }
    public int? TripId { get; set; }
    public string Name { get; set; } = "";
    public bool IsPacked { get; set; }
    public int SortOrder { get; set; }
}

/// <summary>Copied into real tasks when a trip is created, due <see cref="DaysBefore"/> days before it starts.</summary>
public class PreTripTaskTemplate
{
    public int Id { get; set; }
    public string Title { get; set; } = "";
    public int DaysBefore { get; set; }
    public int? DefaultAssigneeId { get; set; }
}

public static class TripRules
{
    /// <summary>Upcoming (soonest first), then ideas and plans, then past trips (latest first).</summary>
    public static (List<Trip> Upcoming, List<Trip> Ideas, List<Trip> Past) Group(IEnumerable<Trip> trips, DateOnly today)
    {
        var list = trips.ToList();
        bool IsPast(Trip t) => t.Status == TripStatus.Done || (t.End is { } e && e < today);
        var past = list.Where(IsPast).OrderByDescending(t => t.Start).ToList();
        var upcoming = list.Where(t => !IsPast(t) && t.Status == TripStatus.Booked).OrderBy(t => t.Start).ToList();
        var ideas = list.Where(t => !IsPast(t) && t.Status is TripStatus.Idea or TripStatus.Planning).OrderBy(t => t.Start ?? DateOnly.MaxValue).ToList();
        return (upcoming, ideas, past);
    }

    public static string StatusName(TripStatus s) => s.ToString();
}
