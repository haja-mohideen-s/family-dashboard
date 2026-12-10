namespace FamilyDashboard.Infrastructure.Live;

public static class Topics
{
    public const string Grocery = "grocery";
    public const string Tasks = "tasks";
    public const string Fees = "fees";
    public const string Goals = "goals";
    public const string Trips = "trips";
    public const string Calendar = "calendar";
    public const string Members = "members";
}

/// <summary>
/// Tells every open screen that a list changed. All Blazor circuits live in this one process,
/// so a singleton event is enough to keep both phones in step within a second.
/// </summary>
public sealed class ChangeNotifier
{
    public event Func<ChangeEvent, Task>? Changed;

    public void Publish(string topic, int? byMemberId = null, string? summary = null)
    {
        var handlers = Changed;
        if (handlers is null) return;
        var e = new ChangeEvent(topic, byMemberId, summary, DateTime.UtcNow);
        foreach (Func<ChangeEvent, Task> h in handlers.GetInvocationList())
            _ = SafeInvoke(h, e);
    }

    private static async Task SafeInvoke(Func<ChangeEvent, Task> handler, ChangeEvent e)
    {
        try { await handler(e); }
        catch { /* a closed circuit must not break the others */ }
    }
}

public sealed record ChangeEvent(string Topic, int? ByMemberId, string? Summary, DateTime AtUtc);
